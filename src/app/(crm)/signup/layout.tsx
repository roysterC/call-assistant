import { titleFor } from "@/lib/page-title";

export const generateMetadata = () => titleFor((m) => m.signup.title);

export default function SignupLayout({ children }: { children: React.ReactNode }) {
  return children;
}
