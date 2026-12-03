# 同频 Tongpin

带频谱波形的本地音频播放器。可以创建房间，邀请好友同步听歌。

## 本地运行

使用 Node.js 22.12+ 或 Node.js 24，安装依赖后启动开发服务。

~~~sh
npm ci
npm run dev
~~~

浏览器打开 http://localhost:8080，选择本地音频文件即可播放。跨设备同听需要在双方都能打开的同一 HTTPS 站点上创建或加入房间。

本地运行默认使用 PGlite。配置 PostgreSQL 连接时，在启动环境设置 DATABASE_URL。

运行 npm test 执行已有的自动检查。运行 npm run build:dev 构建开发预览。

## 开源许可

本项目有权授权的原创源代码采用 [MIT 许可证](LICENSE)。`public/__grok/` 中的 Grok 图标和安装素材，以及 `public/og.jpg`，不在这项代码授权的范围内。
