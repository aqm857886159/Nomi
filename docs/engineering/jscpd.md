# 用 jscpd 查重复代码

只知道要找的功能时，先在仓里找现有实现名称。以「生成中的遮罩」为例：

```sh
rg -n '生成中.*遮罩|GeneratingOverlay|GenerationWaitingSurface' src
```

有代码片段时，在仓库根目录运行 `pnpm jscpd:find <片段文件>`。文件用相应的语言后缀，例如 `overlay.tsx`。命令列出匹配的仓内文件及行号。支持 MCP 的客户端可以调用仓内 `jscpd` 的 `check_duplication`，传入代码和语言。MCP 返回的路径相对于文件所属的扫描目录。

`pnpm run ci:clones` 在现有的 Contracts 机器上扫 `src`、`electron`、`scripts`，跳过测试夹具、词条和生成文件。复制后改名也会检查。完全改写而意思相同的代码可能找不到。检查和查询都在本机处理代码，语义模型未启用。

删掉存量重复后，可运行 `pnpm exec jscpd --baseline .jscpd-baseline.json --update-baseline` 收紧名单。已提交的指纹及其出现次数只减不增。
