# 网页体验端和本地 HTTP 服务

在工作区根执行 `npm run build`、`npm start`，打开控制台打印的 `/battle` 地址。默认绑定 `127.0.0.1:4173`，端口占用时尝试备用端口。可设置 `PORT`。网页的 IndexedDB 与浏览器来源绑定，更换端口前请导出重要记录。

- `scripts/serve.mjs` 提供 HTML、CSS、编译后的 ESM 和受限游戏 API。浏览器导入映射位于 `apps/battle/index.html`。服务只为本机启动页面，不承担网络对战和权威模拟。
- `apps/battle/online.ts` 在主菜单提供联机入口。先在主机运行 `npm run server`，再填写服务器地址和用户名。`online-room.ts` 展示席位、规则和准备确认。开局后按回车聊天，点击“联机存档”保存至服务器。赛后可以下载本局录像，也可以在大厅查询公开录像。
- `apps/battle` 包含页面、控件、画布绘制、GPU 适配、声音和 IndexedDB。`apps/scene.ts` 组合规则结果与纯表现函数。
- `apps/import` 保留服务端的媒体解码、缓存和发布。`library.ts` 加载预处理场景，`installed.ts` 配对数据与表现，`resources.ts` 从 MOD 优先读取资源。`apps/web/markup.ts` 提供标记辅助。

工作区默认使用 `mods/<目录>` 与 `assets/<目录>`。`RTS_MODS`、`RTS_ASSETS` 可改用其他根目录。缺少的分装文件可以放在 `.local/game/<目录>/{art,sound,music}/`。媒体和地图正文均需要独立迁移。测试链接可用 `/battle?auto=1&map=bldfeud` 和 `/battle?yr=0&auto=1&map=xmp08t2`。

添加新的前端包时同时检查 `package.json` 的依赖、`browserModules`、页面导入映射和服务路径白名单。部署到外部前必须自行处理鉴权与资源分发授权。

## 可选编辑器

`/map-editor` 与 `/mod-maker` 使用独立页面。模块按已发现的 npm 包名动态加载，不加入 Web 必需依赖。主菜单读取 `/editor/status`，仅在相应包可用时启用按钮。`scripts/editors.mjs` 组合内容和校验权限，`scripts/editor-storage.mjs` 处理用户目录、工作区及文件替换。请求不能指定文件路径。编辑器核心不依赖 DOM，可由其他前端直接复用。

## 导入

设置的“本地导入”页也能在空资源环境打开。`apps/battle/imports.ts` 收集本机已选择的文件，调用独立 Node 导入器的 `/import/resources` 或 `/import/maps`。完成后刷新页面。服务仅供本机使用，`RTS_USER_DATA` 可指定个人地图库的上级目录。工作区的 `npm run test:import` 会在临时目录验证从空环境恢复。

## 构建与迁移

包名 `@ra2remake/web`。声明的运行和类型依赖包括 `@ra2remake/engine`、`@ra2remake/client`、`@ra2remake/view`、`@ra2remake/mechanics`、`@ra2remake/game`、`@ra2remake/importer`、`opencc-js`。使用 Node.js 22.15 以上版本和 npm。多库工作区先在根目录执行 `npm ci` 和 `npm run build`。单独迁移时保留源码层级，将内部依赖按包名放入目标 npm workspace，先构建依赖，再在本库运行 `npm run build`。`dist` 提供 ESM，导入路径使用 `.js`。

本库有独立的 Git 历史，默认禁止 npm 发布。迁移时核对依赖版本和本地资源，发布前检查授权及 `npm pack --dry-run` 清单。

网页服务启动时使用引擎的包注册表，先按包名查找同级包，再回退到 npm。`apps/import/installed.ts` 从本机包中发现声明式 MOD，向浏览器提供描述和依赖状态。请求 `/battle/manifest` 时重新扫描，修改核心代码后仍需重新构建并重启。
