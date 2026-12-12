/** Source-owned presentation fields shared by the production transform and the audit. */
export type AstNode = { type: string; start: number; end: number; [key: string]: unknown };

export const translatableAttribute = /^(?:alt|aria-description|aria-label|help|error|tooltip|heading|subtitle|title|description|hint|message|placeholder|label|disabledReason|itemLabelPlural|[a-z][A-Za-z]*(?:Label|Placeholder|Hint|Tooltip|Heading|Message|DisabledReason)|mobileTitle|helpText|emptyText|errorText)$/;
export const displayField = /^(?:label|title|subtitle|description|heading|ariaLabel|tooltip|hint|helpText|placeholder|emptyText|emptyMessage|caption|summary|buttonLabel|actionLabel|tabLabel|badgeLabel)$/;
export const labelMapName = /(?:labels?|titles?|descriptions?|_verbs|_text)$/i;
export function isDisplayAttribute(name: string, element?: unknown) {
  return translatableAttribute.test(name) ||
    (name === "action" && typeof element === "string" && ["QueryErrorState", "QueryView", "Viewer", "EmptyState"].includes(element));
}

export function isComponentDisplayDefault(node: AstNode, ancestors: AstNode[]) {
  const prop = ancestors.at(-1);
  if (prop?.type !== "Property" || !translatableAttribute.test(String((prop.key as AstNode).name))) return false;
  const fn = ancestors.findLast(a => /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(a.type));
  if (!fn || !(fn.params as AstNode[]).some(p => p.start <= node.start && node.end <= p.end)) return false;
  const declaration = ancestors[ancestors.indexOf(fn) - 1];
  const name = (fn.id as AstNode | undefined)?.name ??
    (declaration?.type === "VariableDeclarator" ? (declaration.id as AstNode).name : null);
  return typeof name === "string" && /^[A-Z]/.test(name);
}
const optionMember = /^(?:value|key|id|slug|type|kind|section|group|href|to|path|route|icon|Icon|keys|combo|color|tone|variant|className|disabled|onClick|action|options|items|shortcuts|count|surface|sort|statuses|status|tab|view|filter|advanced|selected|active|default|hotkey|shortcut|width|tier|protocol|mode|resolve|dashedBorder|keepsLastSummary|dotClassName|adapter|token|glyph|url|destructive|role|recommended)$/;

/** Only annotate literal copy on plain option objects or named display dictionaries.
 * API results, interpolations, editor values, object spreads and accessors have no provenance here. */
export function staticDisplayFields(object: AstNode, ancestors: AstNode[]): { key: string; text: string }[] {
  const properties = object.properties as AstNode[];
  if (!properties.length || properties.some(p => p.type !== "Property" || p.computed || p.kind !== "init" || p.method)) return [];
  const keys = properties.map(p => String((p.key as AstNode).name ?? (p.key as AstNode).value));
  if (new Set(keys).size !== keys.length || keys.includes("__proto__")) return [];
  let idx = ancestors.length - 1;
  while (idx >= 0 && /^(?:TSAsExpression|TSSatisfiesExpression|ParenthesizedExpression)$/.test(ancestors[idx].type)) idx--;
  const parent = ancestors[idx];
  const binding = parent?.type === "VariableDeclarator" ? (parent.id as AstNode).name : null;
  const dictionary = typeof binding === "string" && labelMapName.test(binding) &&
    !keys.some(k => /^(?:fontSize|fontWeight|textAlign|letterSpacing|lineHeight)$/.test(k)) &&
    properties.every(p => (p.value as AstNode).type === "Literal");
  if (!dictionary && !keys.every(k => displayField.test(k) || optionMember.test(k))) return [];
  return properties.flatMap((p, i) => {
    const key = keys[i], value = p.value as AstNode;
    if ((!dictionary && !displayField.test(key)) || value.type !== "Literal" || typeof value.value !== "string") return [];
    if (!/[A-Za-z]{2}/.test(value.value) || /^(?:text-|bg-|border-|var\(--|#[0-9a-f]{3,8}$)/i.test(value.value)) return [];
    return [{ key, text: value.value }];
  });
}

const displayFormatters = new Set([
  "ago", "automationCountsLine", "candidateReasonWords", "describeCheckAge",
  "describeMetricChart", "describeMetricGap", "describeMetricReadLine", "describeMetricTarget",
  "describeMissingMeasure", "describeReadingAge", "describeRefreshPolicy", "describeSchedule",
  "describeScheduleTrigger", "describeStale", "describeWorkspaceReadinessCause",
  "dispositionRetryUnavailableReason", "driftDetail", "formatActivityOutcome",
  "formatBootSourceDriftSummary", "formatDirtyFieldList", "formatLeaseRemaining",
  "formatMetricViewValue", "formatNextRun", "formatRelativeTime", "formatRelativeTimestamp",
  "formatStoppedAge", "formatTransferProgress", "noCandidatesWords", "oauthCallbackErrorMessage",
  "oauthFailureMessage", "oauthStartFailureMessage", "projectDueStat", "quotaUnavailableMessage",
  "routinePausedNotice", "routineStat", "routineStatusDetail", "stalledWords",
  "unavailableModelReason",
]);

/** Match only presentation helpers. Never pass a computed return value through
 * the dictionary: only the static branches of the expression belong to us. */
export function displayReturn(node: AstNode, ancestors: AstNode[]) {
  if (node.type !== "ReturnStatement") return;
  const fn = ancestors.findLast(a => /^(?:FunctionDeclaration|ArrowFunctionExpression|FunctionExpression)$/.test(a.type));
  if (!fn) return;
  const parent = ancestors[ancestors.indexOf(fn) - 1];
  const name = (fn.id as AstNode | undefined)?.name ??
    (parent?.type === "VariableDeclarator" ? (parent.id as AstNode).name : null);
  if (typeof name !== "string" || !/^[a-z]/.test(name)) return;
  // Connection type is also used as a discriminator, and commands/mentions
  // are inserted into authored messages. Keep their canonical values intact.
  if (name === "connectionTypeLabel") return;
  if (name === "issueMentionTitle" || name === "slashCommandLabel") return;
  if (!/(?:Label|Tooltip|Caption|Heading|Subtitle|Title|Description)$/.test(name) &&
      !displayFormatters.has(name)) return;
  return node.argument as AstNode | undefined;
}

/**
 * Identify const bindings used exclusively as rendered text inside a component.
 * Treat every other use (comparison, payload, shadowing, callback, even an
 * unrelated same-name binding) as ambiguous. Never translate an identifier
 * simply because its name or current value resembles an option.
 */
export function displayInitializers(program: AstNode, children: (n: AstNode) => AstNode[]) {
  const candidates = new Map<string, AstNode>();
  const rendered = new Set<string>();
  const ambiguous = new Set<string>();
  const stack: AstNode[] = [];
  function scan(node: AstNode) {
    if (node.type === "Identifier" && typeof node.name === "string" &&
        /^(?:label|title|tooltip|placeholder|message|[a-z]\w*(?:Label|Message|Heading|Caption|Tooltip|Placeholder|Subtitle))$/.test(node.name)) {
      const parent = stack.at(-1);
      const container = stack.at(-2);
      const name = node.name;
      if (parent?.type === "VariableDeclarator" && parent.id === node && container?.kind === "const" && parent.init &&
          !candidates.has(name) && stack.some(a => a.type === "BlockStatement")) {
        candidates.set(name, parent.init as AstNode);
      } else if (parent?.type === "JSXExpressionContainer" &&
                 (container?.type === "JSXElement" || container?.type === "JSXFragment" ||
                  (container?.type === "JSXAttribute" && isDisplayAttribute(String((container.name as AstNode).name))))) {
        rendered.add(name);
      } else {
        ambiguous.add(name);
      }
    }
    if (node.type === "JSXElement") {
      const opening = node.openingElement as AstNode;
      const tag = (opening.name as AstNode).name;
      if ((typeof tag === "string" && /^(code|kbd|pre|script|style|textarea|noscript)$/.test(tag)) ||
          (opening.attributes as AstNode[]).some(attr => ["contentEditable", "data-i18n-skip"].includes(String((attr.name as AstNode | undefined)?.name)))) {
        // Do not infer display-only use when the component also renders raw text.
        return scanSkipped(node);
      }
    }
    stack.push(node);
    for (const child of children(node)) scan(child);
    stack.pop();
  }
  function scanSkipped(node: AstNode) {
    if (node.type === "Identifier") ambiguous.add(node.name as string);
    for (const child of children(node)) scanSkipped(child);
  }
  scan(program);
  return new Set([...candidates].filter(([name]) => rendered.has(name) && !ambiguous.has(name)).map(([, value]) => value));
}
