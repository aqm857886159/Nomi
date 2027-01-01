import limits from '../heavy-path-baseline.json' with { type: 'json' }

// 从已解析的 ESLint 文件判断。四处同步编码存量各自计数，不能靠删别处的旧调用腾额度。
export function heavyPathRule({ relPath, calleeIdentName, hasDescendant }) {
  return {
    meta: {
      type: 'problem',
      messages: {
        syncImage: '同步图像编码会卡住界面，请用 convertToBlob / toBlob，再用 persistNodeImageBlob 落盘。',
        storeImage: '画布里只存落盘后的资源标识，请勿把 base64 写入 store。',
        stdinError: '写入子进程 stdin 前请给 stdin 注册 error 监听，防止 EPIPE 导致主进程崩溃。',
        nodeSizeBounds: '不要在 nodeSizing.ts 之外重复定义节点尺寸上下界。',
        nodeStreamResponse: '不要把 Node 流交给 Readable.toWeb / new Response，请用 createOwnedFileStream()。',
        ffmpegLoop: '禁止 ffmpeg -loop 静帧输入，请改用 placeOnTimeline()。',
        mainSyncChild: '主进程禁止同步等待外部子进程，请改用异步子进程并设置超时。',
        unguardedFsync: '不要绕过 electron/durability.ts 的落盘屏障，请用 fsyncIfDurable 或先判 isDurable()。',
      },
    },
    create(context) {
      const file = relPath(context)
      const source = context.sourceCode
      const main = file.startsWith('electron/') && file !== 'electron/productionRun/productionRunE2eFixture.ts'
      let imageBudget = Number.isSafeInteger(limits[file]) ? limits[file] : 0
      const stdinWrites = []
      let stdinHandled = false
      const durableScopes = new WeakSet()
      const streamRefs = new WeakSet()
      const nodeStream = (node) => node?.type === 'CallExpression'
        && (calleeIdentName(node.callee) === 'createReadStream' || (node.callee.object?.name === 'Readable' && calleeIdentName(node.callee) === 'from'))
      const report = (node, messageId) => context.report({ node, messageId })
      const encode = (node) => {
        if (--imageBudget < 0) report(node, 'syncImage')
      }
      // executeJavaScript 中的内嵌代码是字符串，ESLint 的 TS 语法树里没有它的调用节点。
      const embedded = (node, text) => {
        const count = text.match(/\.toDataURL\s*\(/g)?.length ?? 0
        for (let i = 0; i < count; i++) encode(node)
      }
      return {
        VariableDeclarator(node) {
          if (!file.endsWith('/nodes/nodeSizing.ts') && /^(?:MIN|MAX)_NODE_(?:WIDTH|HEIGHT)$/.test(node.id.name)) {
            report(node, 'nodeSizeBounds')
          }
          if (node.id.type !== 'Identifier' || !node.init || /FunctionExpression$/.test(node.init.type)) return
          if (!hasDescendant(node.init, nodeStream, source)) return
          // 使用真实绑定而非按变量名和相邻行猜，跨行调用也能识别，内层同名参数不受影响。
          for (const binding of source.getDeclaredVariables(node)) {
            for (const ref of binding.references) streamRefs.add(ref.identifier)
          }
        },
        NewExpression(node) {
          if (node.callee.name === 'Response' && (nodeStream(node.arguments[0]) || streamRefs.has(node.arguments[0]))) {
            report(node, 'nodeStreamResponse')
          }
        },
        Identifier(node) {
          if (main && /^(?:spawnSync|execFileSync|execSync)$/.test(node.name)) report(node, 'mainSyncChild')
        },
        Literal(node) {
          if (node.value === '-loop') report(node, 'ffmpegLoop')
          if (typeof node.value !== 'string') return
          if (main && /^(?:spawnSync|execFileSync|execSync)$/.test(node.value)) report(node, 'mainSyncChild')
          embedded(node, node.value)
        },
        TemplateElement(node) {
          if (node.value.cooked === '-loop' && !node.parent.expressions.length) report(node, 'ffmpegLoop')
          embedded(node, node.value.raw)
        },
        Property(node) {
          if (!/^(url|src)$/.test(node.key.name ?? node.key.value)) return
          if (!/^(?:data[Uu][Rr][Ll]|base64|pngBase64|b64)\b/.test(source.getText(node.value))) return
          if (source.getAncestors(node).some((a) =>
            (a.type === 'CallExpression' && /^(?:updateNode|addNode)$/.test(calleeIdentName(a.callee)))
            || (a.type === 'Property' && (a.key.name ?? a.key.value) === 'result')
            || (a === node.parent && a.properties?.some((p) => (p.key?.name ?? p.key?.value) === 'result')))) {
            report(node, 'storeImage')
          }
        },
        CallExpression(node) {
          const name = calleeIdentName(node.callee)
          const owner = node.callee.object
          if (name === 'toDataURL' && owner) encode(node)
          if (name === 'toWeb' && owner?.name === 'Readable') report(node, 'nodeStreamResponse')
          if (name === 'isDurable' && !node.arguments.length) durableScopes.add(source.getScope(node).variableScope)
          if (name === 'fsyncSync' && file !== 'electron/durability.ts' && !durableScopes.has(source.getScope(node).variableScope)) {
            report(node, 'unguardedFsync')
          }
          if (owner?.property?.name !== 'stdin' || owner.object?.name === 'process') return
          if ((name === 'on' || name === 'once') && node.arguments[0]?.value === 'error') stdinHandled = true
          if (name === 'write' || name === 'end') stdinWrites.push(node)
        },
        'Program:exit'() {
          // 与原检查一样按文件判监听，兼容同一流以别名传进回调后写入。
          if (!stdinHandled) for (const node of stdinWrites) report(node, 'stdinError')
        },
      }
    },
  }
}
