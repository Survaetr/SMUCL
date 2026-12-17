'use strict';
/**
 * CurseForge API Key 内置槽（3.0.0）
 *
 * 目的：整合包页的 CurseForge 来源不再要求用户自己去官网申请、粘贴 Key。
 * 优先级：设置里的临时覆盖（cfApiKey） > 环境变量 SMMCL_CF_KEY > 本文件内置。
 *
 * 如何真正「内置」：把申请到的 Key 填进 BUILTIN_KEYS 数组即可，打包时随源码一起进 exe，
 * 界面上不再出现要 Key 的输入框。一条 Key 可填多个做轮换（429 时自动换下一条）。
 * CurseForge 的 Key 属于申请方，公开分发前请确认其使用条款允许随客户端分发。
 */

// 由维护者填入，例如：['$2a$10$xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx']
const BUILTIN_KEYS = [];

function builtinKeys() {
  const env = String(process.env.SMMCL_CF_KEY || '').trim();
  const list = BUILTIN_KEYS.map((k) => String(k || '').trim()).filter(Boolean);
  if (env) list.unshift(env);
  return Array.from(new Set(list));
}

function hasBuiltin() {
  return builtinKeys().length > 0;
}

module.exports = { builtinKeys, hasBuiltin };
