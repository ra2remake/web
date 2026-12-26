# 网页体验端和本地 HTTP 服务

## 作为 Node.js 库使用

在已构建、安装好游戏模块和资源的工作区内，宿主应用可以直接导入包入口。导入和创建处理器都不会监听端口。

```js
import { createServer } from 'node:http'
import { createWebHandler } from '@ra2remake/web'

const handle = createWebHandler({ rootPage: false })
const server = createServer((req, res) => {
  handle(req, res, () => {
    res.writeHead(404)
    res.end()
  })
})
server.listen(8080, '127.0.0.1')
```

访问 `/battle`。游戏使用同源绝对路径，处理器需挂在根路径，覆盖 `/battle/*`、`/modules/*`、`/dist/*`、`/vendor/*` 和样式表等。默认也提供 `/`，可用 `rootPage: false` 留给宿主。未匹配请求会调用可选的第三个参数 `next`。也可以直接使用 `createServer(createWebHandler())`。

默认禁用编辑器及资源导入。仅在可信本机环境中启用 `allowEditing: true`，由宿主限制请求来源。联机对战仍需单独启动对战服务器。

游戏设置和上一次单机开局选择保存在当前浏览器的站点存储中。显式指定地图、版本或启动参数的链接优先。随机选择只记住选项，手工输入的种子才会固定。不同浏览器配置文件隔离偏好和本地存档，同一配置文件的同源标签页共用站点存储，各自独立运行对局。

## 触屏操作

触屏设备进入对局时自动切换横屏并请求全屏。从链接直接开局或等待联机开局时，可能要先触摸一次战场才能全屏。浏览器拒绝全屏或系统方向锁定时，游戏仍使用横屏布局。主菜单左下角和战场顶部可以手动切换全屏，设备竖放时还可以切换页面方向。

- 左侧“指令”默认开启。单指拖动框选部队，点地面或目标下令。切到“观察”后，单指拖动画面，双指捏合或张开缩放。观战和录像回放只开放观察模式。
- 底部可全选己方单位、移动攻击、强制攻击、警戒、分散或停止。点“规划模式”后依次下令，再点一次提交。要放弃规划，先退出当前瞄准工具，再点“取消”。
- 建筑就绪后点生产图标，再点地图预览蓝图。可重新点选位置或切到观察模式移动视角。回到指令模式，点蓝图旁的“确认”才会摆放。红色按钮表示该位置无法建造。

## 目录与运行

在工作区根执行 `npm run build`、`npm start`，打开控制台打印的 `/battle` 地址。默认绑定 `127.0.0.1:3020`，端口占用时尝试备用端口。可设置 `PORT`。网页的 IndexedDB 与浏览器来源绑定，更换端口前请导出重要记录。

反向代理部署时，设置 `WEB_PUBLIC_HOST` 为代理转发的 Host（如 `game.example.org`），显式指定 `PORT=3020`。此模式仍只监听回环地址，允许指定的 Host，并关闭编辑器、资源导入和端口回退。可用 `WEB_SERVER_URL=ws://server.example.org/battle` 指定联机默认地址，玩家保存的地址优先。库模式可传入 `createWebHandler({ serverUrl })`，由宿主检查 Host。

- `scripts/serve.mjs` 提供 HTML、CSS、编译后的 ESM 和受限游戏 API。浏览器导入映射位于 `apps/battle/index.html`。联机对战和权威模拟由独立服务器承担。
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
