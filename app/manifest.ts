import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "JSAN OpsDesk",
    short_name: "OpsDesk",
    description:
      "JSAN OpsDesk — roster, attendance, leave, compliance and driver portal.",
    start_url: "/",
    display: "standalone",
    background_color: "#062b45",
    theme_color: "#03548b",
    orientation: "portrait-primary",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
