// 试跑下单的新进程里顶替 electron：设置目录就是命令行第一个参数，密钥是假的、只在本进程加解密。
const { Buffer } = require('node:buffer')
module.exports = {
  app: { getPath: () => process.argv[2], getName: () => 'Nomi', isPackaged: false },
  ipcMain: { on() {}, handle() {}, removeHandler() {} },
  safeStorage: { isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from(`enc:${value}`),
    decryptString: value => value.toString().replace(/^enc:/, '') },
}
