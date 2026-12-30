---
name: root-cause-remediation
description: "Mandatory for every Nomi corrective change: bugs, regressions, CI-only failures, flaky tests, performance or security defects, review findings. Trace to the source, change the step that should have caught it, and state three sentences in the PR."
---

# 查根再改（规则 P2「修根因、改系统」）

## 判断用的四条

1. **身份和主人跟着东西走。** 后面要用的信息从产生起就带着，向主人要；在入口之后靠解析、列清单、再算一遍找回来的，就是错。
2. **状态照实说。** 成功、失败、没结束、不知道分开记；「不知道」和过期的知道，不当成失败，也不当成没发生。
3. **做完由目的定。** 先写清用结果的人要做成什么。什么都不做、全拦下、删功能、拿旧结果冒充，都要通不过。
4. **挡要记账。** 拒绝、上限、确认、置灰，只在不可逆损失、花错钱、安全边界上才对；对方要知道为什么、还有什么路。

## 步骤

1. 最小样例复现，改产品代码前留下失败输出。
2. 倒着追：症状 → 直接原因 → 谁调用的 → 传了什么值 → 这个值最早从哪来。一直追到源头，在源头修，不在冒出来的地方挡。
3. 查这个对象以前定过、删过什么；`node scripts/door-map.mjs <符号或文件>` 数门，同类入口和每个读它的地方一起修。
4. 让错误造不出来：先删分叉路径，再用类型或 Schema 堵，再共用一个内核；做不到才事后扫描。同一个提交删旧。
5. 一次只验一个猜想。修了三次还不行，或每修一处别处又冒新毛病，就是结构错了：不许修第四次，照规则 RW「反复修先停下看类根因」停下。
6. 第三方行为查现行官方文档和已装版本；测试照规则 P3「全绿不等于完成」。
7. 正文 `## 系统改进` 照规则 P2 写。教训往上放：能并成一个主人就不加检查，能加检查就不写规范，能写规范就不写笔记；写过还再犯，升一级。

## 不许这样修

不证明就放宽校验；只改测试、文档或加 fallback；没在用户的同等条件下复现就说解决了。

> 第 2、5 步取自 obra/superpowers systematic-debugging@522986d，第 7 步取自 EveryInc ce-compound@0352f7c，均 MIT。
