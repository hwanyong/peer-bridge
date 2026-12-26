import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { parseJsonArray, runPowerShell, systemExe } from './windows-tools.mjs'

// 파일을 실행 중인 사용자 밖의 누가 읽을 수 있는지. 비밀 값을 담은 파일(card launch 의 --env-json)을 받기 전에 본다.
// 반환값은 읽을 수 있는 쪽의 이름 목록이고, 빈 배열이면 실행 중인 사용자만 읽을 수 있다.
//   macOS · Linux: 그룹 · 다른 사용자 권한 비트(mode & 0o077). 켜져 있으면 ['group', 'other'] 중 켜진 쪽
//   Windows: ACL 의 허용 항목 중 읽기 권한(ReadData · GenericRead · GenericAll)이 있는 SID.
//     실행 중인 사용자 · SYSTEM(S-1-5-18) · Administrators(S-1-5-32-544)는 뺀다. root 가 모든 파일을 읽는 POSIX 와 같은 범위다.
//     ACL 을 읽지 못하면 ['(ACL not readable)'] 이다. 비밀 값을 지키는 검사라 읽지 못했을 때 통과시키지 않는다
const ACL_SCRIPT = `$acl = Get-Acl -LiteralPath $env:PBRIDGE_ACL_FILE
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$allowed = @($me, 'S-1-5-18', 'S-1-5-32-544')
$rows = @($acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) | Where-Object {
  $mask = [int]$_.FileSystemRights
  $_.AccessControlType -eq 'Allow' -and $allowed -notcontains $_.IdentityReference.Value -and (($mask -band 0x1) -or ($mask -band 0x80000000) -or ($mask -band 0x10000000))
} | ForEach-Object {
  $sid = $_.IdentityReference
  try { $sid.Translate([System.Security.Principal.NTAccount]).Value } catch { $sid.Value }
})
ConvertTo-Json -Compress -InputObject @($rows | Select-Object -Unique)`

// 실행 중인 사용자의 SID. whoami /user /fo csv /nh 의 출력은 "<도메인>\<이름>","S-1-5-21-…" 한 줄이다
const readCurrentUserSid = () => {
  const res = spawnSync(systemExe('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true })
  const sid = /"(S-1-[\d-]+)"/.exec(res.stdout ?? '')?.[1]
  if (!sid) throw new Error(`whoami /user did not give a SID: ${res.error?.message ?? res.stdout}`)
  return sid
}

// 폴더를 실행 중인 사용자만 쓰게 한다. macOS · Linux 는 mode 0700 이다.
// Windows 의 mkdir 은 mode 를 쓰지 않고 상위 폴더의 ACL 을 물려받는다. 그래서 상속을 끊고(/inheritance:r) 실행 중인 사용자 ·
// SYSTEM(S-1-5-18) · Administrators(S-1-5-32-544)에만 모든 권한을 준다. root 가 모든 파일을 읽는 POSIX 와 같은 범위다.
// (OI)(CI) 로 그 아래 파일 · 폴더가 이 ACL 을 물려받는다. ACL 을 바꾸지 못하면 예외를 던진다
export const restrictToOwner = (dir) => {
  if (process.platform != 'win32') return fs.chmodSync(dir, 0o700)
  const grants = [readCurrentUserSid(), 'S-1-5-18', 'S-1-5-32-544'].map((sid) => `*${sid}:(OI)(CI)F`)
  const res = spawnSync(systemExe('icacls.exe'), [dir, '/inheritance:r', '/grant:r', ...grants], { encoding: 'utf8', windowsHide: true })
  if (res.error || res.status != 0) {
    throw new Error(`icacls ${dir} /inheritance:r failed: ${res.error?.message ?? `${res.stdout}${res.stderr}`.trim()}`)
  }
}

export const readOtherReaders = (file) => {
  if (process.platform == 'win32') {
    const readers = parseJsonArray(runPowerShell(ACL_SCRIPT, { env: { PBRIDGE_ACL_FILE: file } }))
    return readers == null ? ['(ACL not readable)'] : readers.map(String)
  }
  const mode = fs.statSync(file).mode
  return [
    ...((mode & 0o070) != 0 ? ['group'] : []),
    ...((mode & 0o007) != 0 ? ['other'] : []),
  ]
}

// 다른 프로세스가 배타 잠금을 건 파일. agy 는 열려 있는 대화의 lock 파일에 gofrs/flock 의 TryLock 으로 배타 잠금을 건다
// (agy 실행 파일에 google3/third_party/golang/flock 이 들어 있고, macOS 의 agy 1개가 거는 잠금이 LOCK_EX 인 것을 2026-12-26 에 확인했다).
//   macOS · Linux: flock(LOCK_EX | LOCK_NB)을 걸어 보고, 걸리면 바로 푼다. perl 을 쓰고, 없으면 python3 을 쓴다.
//     도구를 실행하지 못했으면 null 이다
//   Windows: gofrs/flock 은 LockFileEx 로 0번 바이트 1개에 배타 잠금을 건다. 그 잠금은 다른 핸들의 읽기도 막으므로 1바이트를 읽어 본다.
//     빈 파일이어도 잠겨 있으면 ERROR_LOCK_VIOLATION(Node 의 EBUSY)이고, 아니면 0바이트를 읽는다. 외부 프로세스를 띄우지 않는다
// 반환값은 잠긴 경로의 Set 이다
const FLOCK_PERL = 'for my $f (@ARGV) { if (open(my $fh, "<", $f)) { if (!flock($fh, LOCK_EX | LOCK_NB)) { print "$f\\n"; } else { flock($fh, LOCK_UN); } close($fh); } }'
const FLOCK_PYTHON = 'import fcntl, os, sys\nfor p in sys.argv[1:]:\n try:\n  fd = os.open(p, os.O_RDONLY)\n  try:\n   fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)\n   fcntl.flock(fd, fcntl.LOCK_UN)\n  except BlockingIOError:\n   print(p)\n  finally:\n   os.close(fd)\n except OSError:\n  pass'

const isReadBlocked = (file) => {
  let fd
  try {
    fd = fs.openSync(file, 'r')
  } catch {
    // 목록을 읽은 뒤 지워졌거나 열 수 없다. 잠긴 것으로 보지 않는다
    return false
  }
  try {
    fs.readSync(fd, Buffer.alloc(1), 0, 1, 0)
    return false
  } catch (err) {
    if (err.code == 'EBUSY') return true
    throw err
  } finally {
    fs.closeSync(fd)
  }
}

const readFlocked = (files) => {
  const perl = spawnSync('perl', ['-MFcntl=:flock', '-e', FLOCK_PERL, ...files], { encoding: 'utf8', timeout: 600 })
  const res = perl.error ? spawnSync('python3', ['-c', FLOCK_PYTHON, ...files], { encoding: 'utf8', timeout: 800 }) : perl
  if (res.error) return null
  return new Set(res.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
}

export const readLockedFiles = (files) => {
  if (files.length == 0) return new Set()
  return process.platform == 'win32' ? new Set(files.filter(isReadBlocked)) : readFlocked(files)
}
