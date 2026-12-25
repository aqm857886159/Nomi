// 必须是入口的第一条 import：演示页里的应用代码照常读写 localStorage（画布小地图开没开、配色……），
// 但这些是访客在官网上随手点出来的，不该留到下次访问，也不该写进官网同源的存储里。
// 换成只活在这一页内存里的 Storage，应用代码一行不改。
import { MemoryStorage } from './demoStorage'
Object.defineProperty(window, 'localStorage', { value: new MemoryStorage(), configurable: true })
Object.defineProperty(window, 'sessionStorage', { value: new MemoryStorage(), configurable: true })
