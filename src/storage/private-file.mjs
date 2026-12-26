import fs from 'node:fs'

// 비밀 값을 담을 수 있는 파일. 실행 중인 사용자만 읽고 쓰게 0600 으로 만든다. 폴더의 권한은 만드는 쪽이 정한다
const FILE_MODE = 0o600

// open 의 mode 는 umask 를 거치므로 fchmod 로 0600 을 맞춘다
export const openPrivateFile = (file, flags) => {
  const fd = fs.openSync(file, flags, FILE_MODE)
  fs.fchmodSync(fd, FILE_MODE)
  return fd
}

export const writePrivateFile = (file, data, flags) => {
  const fd = openPrivateFile(file, flags)
  try {
    fs.writeFileSync(fd, data)
  } finally {
    fs.closeSync(fd)
  }
}

// 읽는 쪽이 쓰다 만 파일을 보지 않게 임시 파일에 쓰고 rename 한다
export const writePrivateJson = (target, value) => {
  const tmp = `${target}.${process.pid}.tmp`
  writePrivateFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'w')
  fs.renameSync(tmp, target)
}
