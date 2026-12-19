/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['node:sqlite', 'mammoth', 'mailparser', 'pdf-lib', '@pdf-lib/fontkit'],
  webpack: (config, { isServer }) => {
    if (isServer) {
      const ext = Array.isArray(config.externals)
        ? config.externals
        : [config.externals].filter(Boolean);
      config.externals = [...ext, 'node:sqlite'];
    }
    return config;
  },
};

export default nextConfig;
