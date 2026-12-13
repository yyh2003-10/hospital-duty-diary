# 值班日记

基于 Three.js 的医院自由活动沙盒。项目使用 Vite 构建为单文件网页，可本地运行，也可部署到 GitHub Pages。

## 本地运行

```sh
npm ci
npm run dev
```

## GitHub Pages

将 `main` 分支推送到 GitHub 后，`.github/workflows/deploy.yml` 会自动构建并发布 `dist/`。首次启用时，在仓库的 **Settings → Pages → Build and deployment** 中将 **Source** 设为 **GitHub Actions**。

发布成功后，可以在同一页面查看站点地址，并在那里手动设置自定义域名。DNS 记录按 GitHub Pages 对应的域名说明配置。

每次推送到 `main` 都会重新构建和发布；也可以从 **Actions** 手动运行发布流程。
