import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    '/api/staff/legal-documents/send': ['./public/forms/i9.pdf', './public/forms/w4-2026.pdf'],
    '/api/onboarding': ['./private-assets/initial-handbook.docx'],
  },
};

export default nextConfig;
