# 共享轨迹预览

本地私有依赖，仅包含两端共用的纯预览逻辑。`npm ci` 后运行 `npm run build` 输出 `dist/` 中的 ESM JavaScript 与声明；服务端通过包默认入口消费编译结果，Web 通过 `/source` 子入口消费 TypeScript。`npm test` 使用合成输入，不读取实际 Codex 数据。
