import { titleFor } from "@/lib/page-title";

export const generateMetadata = () => titleFor((m) => m.login.signIn);

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
