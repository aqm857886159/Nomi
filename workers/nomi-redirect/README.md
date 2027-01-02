# nomi-redirect

`http://nomiaqm.com/*` 和 `www.nomiaqm.com` 用 301 跳到 `https://nomiaqm.com`，路径和查询串原样保留。

进这个文件夹再操作，wrangler 读本目录的 `wrangler.json`：

```sh
cd workers/nomi-redirect
npx wrangler deploy --dry-run   # 演练
npx wrangler deploy             # 发布
npx wrangler delete             # 退回原样：连同路由、www 域名一起删掉
```
