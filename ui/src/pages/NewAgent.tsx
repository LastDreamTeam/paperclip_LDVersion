import { translateUiLiteral } from "@/i18n/LegacyLiteralLocalizer";
import { useEffect } from "react";
import { useTranslation } from "@/i18n";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { NewAgentSetup } from "../components/new-agent/NewAgentSetup";

export function NewAgent() {
  const { setBreadcrumbs } = useBreadcrumbs();
  const { t } = useTranslation();
  useEffect(() => {
    setBreadcrumbs([
      { label: translateUiLiteral("Agents"), href: "/agents" },
      { label: translateUiLiteral("New agent") },
    ]);
  }, [setBreadcrumbs, t]);
  return <NewAgentSetup />;
}
