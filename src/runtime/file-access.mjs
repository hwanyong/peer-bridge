import fs from 'node:fs'
import { parseJsonArray, runPowerShell } from './powershell.mjs'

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

export const readOtherReaders = (file) => {
  if (process.platform == 'win32') {
    const text = runPowerShell(ACL_SCRIPT, { env: { PBRIDGE_ACL_FILE: file } })
    return text.trim().startsWith('[') ? parseJsonArray(text).map(String) : ['(ACL not readable)']
  }
  const mode = fs.statSync(file).mode
  return [
    ...((mode & 0o070) != 0 ? ['group'] : []),
    ...((mode & 0o007) != 0 ? ['other'] : []),
  ]
}
