/** @type {import('next').NextConfig} */
const nextConfig = {
  // 纯静态导出：构建后产出 out/ 目录，可直接托管，无需 Node 后端
  output: 'export',
  images: { unoptimized: true },
};
export default nextConfig;
