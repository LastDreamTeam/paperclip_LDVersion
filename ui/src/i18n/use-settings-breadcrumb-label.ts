import { useTranslation } from "./index";

export function useSettingsBreadcrumbLabel() {
  const { t } = useTranslation(undefined, { keyPrefix: "settingsBreadcrumb" });
  return t;
}
