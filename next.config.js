/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'drive.google.com',
      },
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
      }
    ]
  },
  // Landing pages are static HTML in public/ (served at / and /program)
  async rewrites() {
    return {
      beforeFiles: [
        { source: '/', destination: '/landing/index.html' },
        { source: '/full-support-program', destination: '/full-support-program/index.html' },
      ],
    };
  },
  // HAPUS output: 'export' dan unoptimized: true
}

module.exports = nextConfig