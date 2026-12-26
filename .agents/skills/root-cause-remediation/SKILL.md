---
name: root-cause-remediation
description: "Mandatory for every Nomi corrective change: bugs, regressions, CI-only failures, flaky tests, performance or security defects, review findings. Think through the class root, change the step that should have caught it, and state three sentences in the PR."
---

# Root Cause Remediation

Act as an investigator and system owner, not a patch author: restore the missing invariant at the earliest shared boundary. This is the operating source for P2.

## 判断用的四条

**1 身份和主人跟着东西走。** 后面还会用到的东西，从产生起带着身份和负责它的主人；之后按身份找、向主人要结论，不在别处重新推断。
问：这段代码是不是在入口之后，靠解析、分支、列清单、再算一遍，去找回本该带着的信息？

**2 状态照实说。** 成功、失败、还没结束、不知道分开记；到点只说明「不等了」，事情仍归主人跟到底。
问：「不知道」和过期的知道，有没有被当成失败、没发生或还对？

**3 做完由目的定，判据要能失败。** 动手前写清用结果的人要做成什么。什么都不做、全部拦下、删掉功能、拿旧结果冒充新结果，都要通不过。

**4 挡是转嫁代价，要记账。** 锁、拒绝、跳过、上限、确认、置灰，只有「不做」本身是目的时才算对（不可逆的损失、花错钱、安全边界），这时对方要知道为什么、还有路做成原本的事。

## 步骤

1. 用最小的确定性样例复现，改产品代码前先留下失败输出。
2. 沿整条链查到请求、写盘、解码那一层。分清症状、直接原因和类根因。
3. 查这个对象以前定过什么、删过什么；沿原方向修、换做法、删掉里挑一个。
4. 改之前数门：`node scripts/door-map.mjs <符号或文件>`，同类入口一起修。改的是共用读取面时，每个读它的地方都核一遍。
5. 在最早的共用边界让错误造不出来：先删分叉路径、用类型或 Schema 表达不了、或共用同一个内核；做不到才事后扫描。同一个提交删掉旧行为。
6. 第三方行为查现行官方文档和已装版本。
7. 测试和反例几条照规则 P3。
8. PR 正文 `## 系统改进` 照规则 P2「修根因、改系统」写。

## 不许这样修

- 不证明不变量就放宽正则或校验。
- 只改测试、文档或加 fallback 当修好。
- 没在用户的同等条件下复现就说解决了。

## 过渡

`check:root-cause-contracts` 和提交钩子的 `Direction-Check` 检查还没删完；它们报红时照报错做最少的一份，删掉之后这节一起删。
