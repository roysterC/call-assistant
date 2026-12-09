import { titleFor } from "@/lib/page-title";

export const generateMetadata = () => titleFor((m) => m.onb.pageTitle);

export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
