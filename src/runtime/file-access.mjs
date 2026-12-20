import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { parseJsonArray, runPowerShell, runPowerShellAsync, systemExe } from './windows-tools.mjs'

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

// 다른 프로세스가 잠금을 건 파일. 그 파일에 배타 잠금을 걸 수 없으면 잠긴 것이다. 잠금을 걸 수 있으면 바로 푼다.
//   macOS · Linux: flock(LOCK_EX | LOCK_NB). perl 을 쓰고, 없으면 python3 을 쓴다
//   Windows: 0번 바이트 1개에 LockFile. agy 실행 파일에 든 flock 패키지(google3/third_party/golang/flock, macOS 판에서
//     unix.Flock 을 부른다)가 gofrs/flock 이면 Windows 에서 LockFileEx 로 거는 범위다. 실제 agy 로는 아직 확인하지 않았다
// 반환값은 잠긴 경로의 Set 이고, 도구를 실행하지 못했으면 null 이다
const FLOCK_PERL = 'for my $f (@ARGV) { if (open(my $fh, "<", $f)) { if (!flock($fh, LOCK_EX | LOCK_NB)) { print "$f\\n"; } else { flock($fh, LOCK_UN); } close($fh); } }'
const FLOCK_PYTHON = 'import fcntl, os, sys\nfor p in sys.argv[1:]:\n try:\n  fd = os.open(p, os.O_RDONLY)\n  try:\n   fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)\n   fcntl.flock(fd, fcntl.LOCK_UN)\n  except BlockingIOError:\n   print(p)\n  finally:\n   os.close(fd)\n except OSError:\n  pass'
// 경로는 줄바꿈으로 이어 env 로 넘긴다. Windows 의 파일 이름에는 줄바꿈이 들어갈 수 없다
const LOCK_SCRIPT = `$files = $env:PBRIDGE_LOCK_FILES -split "\`n"
$locked = @($files | Where-Object {
  try {
    $stream = [System.IO.File]::Open($_, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]'ReadWrite, Delete')
  } catch {
    return $false
  }
  try {
    $stream.Lock(0, 1)
    $stream.Unlock(0, 1)
    $false
  } catch [System.IO.IOException] {
    $true
  } finally {
    $stream.Dispose()
  }
})
ConvertTo-Json -Compress -InputObject $locked`

const lockedSet = (text) => {
  const files = parseJsonArray(text)
  return files == null ? null : new Set(files.map(String))
}

const readFlocked = (files) => {
  const perl = spawnSync('perl', ['-MFcntl=:flock', '-e', FLOCK_PERL, ...files], { encoding: 'utf8', timeout: 600 })
  const res = perl.error ? spawnSync('python3', ['-c', FLOCK_PYTHON, ...files], { encoding: 'utf8', timeout: 800 }) : perl
  if (res.error) return null
  return new Set(res.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
}

export const readLockedFiles = (files) => {
  if (files.length == 0) return new Set()
  if (process.platform != 'win32') return readFlocked(files)
  return lockedSet(runPowerShell(LOCK_SCRIPT, { env: { PBRIDGE_LOCK_FILES: files.join('\n') } }))
}

// readLockedFiles 와 같고, Windows 에서 PowerShell 을 기다리는 동안 이벤트 루프를 막지 않는다
export const readLockedFilesAsync = async (files) => {
  if (files.length == 0 || process.platform != 'win32') return readLockedFiles(files)
  return lockedSet(await runPowerShellAsync(LOCK_SCRIPT, { env: { PBRIDGE_LOCK_FILES: files.join('\n') } }))
}
