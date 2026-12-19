import { titleFor } from "@/lib/page-title";

export const generateMetadata = () => titleFor((m) => m.auth.verifyTitle);

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
