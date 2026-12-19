import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Relay — BDU · AzDOC Sənəd Yönləndirmə Sistemi',
  description: 'Bakı Dövlət Universiteti üçün AzDOC Pro Zero-Trust AI sənəd giriş və yönləndirmə qatı (Team Hash4)',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="az">
      <body className="bg-[#F5F6F8] text-[#111827] antialiased selection:bg-blue-100 selection:text-blue-900">
        {children}
      </body>
    </html>
  );
}
