import type { Metadata, Viewport } from "next";
import { Geist_Mono } from "next/font/google";
import { ThemeProvider } from "next-themes";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PwaRegister } from "@/components/pwa-register";
import { FetchProgress } from "@/components/shared/fetch-progress";
import "./globals.css";

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "JSAN OpsDesk",
    template: "%s · JSAN OpsDesk",
  },
  description:
    "JSAN OpsDesk — roster, attendance, leave, compliance and driver portal for JSAN Consulting field operations.",
  applicationName: "JSAN OpsDesk",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "JSAN OpsDesk",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#03548b" },
    { media: "(prefers-color-scheme: dark)", color: "#071e30" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistMono.variable} h-full`}
    >
      <body className="min-h-full flex flex-col">
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
          <TooltipProvider delayDuration={200}>
            {children}
            <Toaster richColors position="top-center" />
            <PwaRegister />
            <FetchProgress />
          </TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
