import React from 'react';
import { RelayConsole } from '@/components/RelayConsole';

export default function ConsoleLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <RelayConsole>{children}</RelayConsole>;
}
