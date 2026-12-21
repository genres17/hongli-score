/** @type {import('next').NextConfig} */
// 用 QMT_BASE_PATH 环境变量控制资源前缀：
// - GitHub Pages 部署时：QMT_BASE_PATH=/hongli-score npm run build
// - 本地/飞书截图时：默认空（根路径）
const nextConfig = {
  output: 'export',
  images: { unoptimized: true },
  basePath: '/hongli-score',
  assetPrefix: '/hongli-score',
};
export default nextConfig;
