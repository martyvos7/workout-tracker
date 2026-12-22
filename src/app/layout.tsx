import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/lib/auth";
import { AppShell } from "@/components/AppShell";
import { SWRegister } from "@/components/SWRegister";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "SCARSPLIT by martyn",
  description: "Phone-first progressive overload training log.",
  applicationName: "SCARSPLIT by martyn",
  appleWebApp: { capable: true, title: "SCARSPLIT", statusBarStyle: "black-translucent" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0b0d10",
};

// Apply the saved theme and language tag before paint to avoid a flash.
const themeScript = `try{var t=localStorage.getItem('wt-theme')||'dark';var l=t==='light'||(t==='system'&&matchMedia('(prefers-color-scheme: light)').matches);if(l)document.documentElement.classList.add('light');document.documentElement.style.colorScheme=l?'light':'dark';var g=localStorage.getItem('wt-lang');if(g&&/^(es|fr|de|pt|it)$/.test(g))document.documentElement.lang=g}catch(e){}`;

// The LOAD link: any "load…" domain shows LOAD instead of SCARSPLIT (logo, tab title, home-screen name).
const brandScript = `try{if(/^load/.test(location.hostname)){var d=document,h=d.documentElement;h.dataset.brand='load';d.title='LOAD by martyn';var m=d.querySelector('meta[name="apple-mobile-web-app-title"]');if(m)m.content='LOAD';var a=d.querySelector('meta[name="application-name"]');if(a)a.content='LOAD by martyn';var l=d.querySelector('link[rel="manifest"]');if(l)l.href='/load.webmanifest';new MutationObserver(function(){if(d.title.indexOf('SCARSPLIT')>=0)d.title=d.title.replace('SCARSPLIT','LOAD')}).observe(d.head,{childList:true,subtree:true,characterData:true})}}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geistSans.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        {process.env.NEXT_PUBLIC_SUPABASE_URL && <link rel="preconnect" href={process.env.NEXT_PUBLIC_SUPABASE_URL} crossOrigin="anonymous" />}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script dangerouslySetInnerHTML={{ __html: brandScript }} />
      </head>
      <body className="min-h-full">
        <AuthProvider>
          <AppShell>{children}</AppShell>
        </AuthProvider>
        <SWRegister />
      </body>
    </html>
  );
}
