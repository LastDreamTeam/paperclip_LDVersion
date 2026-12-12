import path from "node:path";
import { parseSync, type Plugin } from "vite";
import { decodeJsxEntities } from "./vite-jsx-entities";
import { displayField, isComponentDisplayDefault, isDisplayAttribute, labelMapName, displayInitializers, displayReturn, staticDisplayFields, type AstNode as Node } from "./vite-ui-copy";

// The static localization pass walks the ESTree/oxc AST that Vite already ships
// (TypeScript 7 no longer exposes the JavaScript compiler API).
const helper = "__paperclipTranslateUiLiteral";
const localeHook = "__paperclipUseUiLiteralLocale";
const register = "__paperclipRegisterDisplay";
const read = "__paperclipReadDisplay";
const userFeedbackCalls = /^(?:(?:window\.)?(?:alert|confirm|prompt)|set[A-Za-z]*Error|set(?:Error|RuntimeAction|ScanStatus)Message|(?:addToast|pushToast|showToast|toast)|(?:toast|toasts)\.(?:error|info|success|warn|warning))$/;
const skippedElements = new Set(["code", "kbd", "noscript", "pre", "script", "style", "textarea"]);
const transparentWrappers = new Set([
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSTypeAssertion",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
]);

function isNode(value: unknown): value is Node {
  return Boolean(value) && typeof value === "object" && typeof (value as Node).type === "string";
}

function children(node: Node): Node[] {
  const result: Node[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") continue;
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) result.push(item);
    } else if (isNode(value)) {
      result.push(value);
    }
  }
  return result.sort((left, right) => left.start - right.start);
}

/** Insert generated code after a module or function's directive prologue. */
function afterDirectives(scope: Node, fallback: number) {
  let position = fallback;
  for (const statement of scope.body as Node[]) {
    if (statement.type !== "ExpressionStatement" || typeof statement.directive !== "string") break;
    position = statement.end;
  }
  return position;
}

function callName(expression: Node): string {
  if (expression.type === "Identifier") return expression.name as string;
  if (expression.type === "MemberExpression" && !expression.computed) {
    return `${callName(expression.object as Node)}.${(expression.property as Node).name as string}`;
  }
  return "";
}

function isTranslationCall(node: Node) {
  if (node.type !== "CallExpression") return false;
  const name = callName(node.callee as Node);
  return name === "t" || name.endsWith(".t") || name === helper;
}

function quasiText(quasi: Node) {
  const value = quasi.value as { cooked: string | null; raw: string };
  return value.cooked ?? value.raw;
}

function expressionText(node: Node): string | null {
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral") {
    const quasis = node.quasis as Node[];
    let value = quasiText(quasis[0]);
    for (let index = 1; index < quasis.length; index += 1) {
      value += `{{value${index}}}${quasiText(quasis[index])}`;
    }
    return value;
  }
  return null;
}

function containsEnglish(value: string) {
  return /[A-Za-z]{2,}/.test(value.replace(/{{value\d+}}/g, ""));
}

// Matches the whitespace folding performed for JSX text by React's compiler.
function cleanJsxText(value: string) {
  const lines = value.replace(/\r\n?/g, "\n").split("\n");
  let lastNonEmptyLine = 0;
  for (let index = 0; index < lines.length; index += 1) {
    if (/[^ \t]/.test(lines[index])) lastNonEmptyLine = index;
  }
  let result = "";
  for (let index = 0; index < lines.length; index += 1) {
    let line = lines[index].replace(/\t/g, " ");
    if (index !== 0) line = line.replace(/^ +/, "");
    if (index !== lines.length - 1) line = line.replace(/ +$/, "");
    if (!line) continue;
    result += line;
    if (index !== lastNonEmptyLine) result += " ";
  }
  return result;
}

/** Wrap display literals in the board source before Vite compiles JSX. */
export function staticUiLocalization(): Plugin {
  return {
    name: "paperclip-static-ui-localization",
    enforce: "pre",
    transform(source, rawId) {
      const id = rawId.split("?", 1)[0];
      const normalizedId = id.split(path.sep).join("/");
      if (
        !/\.tsx?$/.test(id) ||
        !normalizedId.includes("/ui/src/") ||
        normalizedId.includes("/node_modules/") ||
        normalizedId.includes("/src/i18n/") ||
        /(?:\.test|\.stories)\.tsx?$/.test(id)
      ) return null;

      const parsed = parseSync(id, source, { lang: id.endsWith(".tsx") ? "tsx" : "ts", sourceType: "module" });
      const program = parsed.program as unknown as Node;
      const replacements = new Map<number, { end: number; value: string }>();
      const componentBodies = new Map<number, Node>();
      const ancestors: Node[] = [];
      const displayValues = displayInitializers(program, children);
      const registrations: [number, { end: number; value: string }][] = [];

      /** Keep preformatted examples and explicitly skipped elements verbatim. */
      function isInsideSkippedElement(node: Node) {
        return ancestors.some((ancestor) => {
          if (ancestor.type !== "JSXElement") return false;
          const name = (ancestor.openingElement as Node).name as Node;
          const attributes = (ancestor.openingElement as Node).attributes as Node[];
          if (attributes.some((attr) => attr.type === "JSXAttribute" &&
              ["data-i18n-skip", "contentEditable"].includes((attr.name as Node).name as string))) return true;
          const tag = source.slice(name.start, name.end).toLowerCase();
          // Allow the attribute visitor to process only the editor's own labels.
          // Do not traverse attribute payloads, default values or authored text.
          if (tag === "textarea" && (node === ancestor.openingElement ||
              (node.type === "JSXAttribute" && ancestors.at(-1) === ancestor.openingElement))) return false;
          return skippedElements.has(tag);
        });
      }

      /** Subscribe the enclosing React component without remounting the router. */
      function markComponentOwner() {
        for (let index = ancestors.length - 1; index >= 0; index -= 1) {
          const current = ancestors[index];
          if (current.type === "FunctionDeclaration") {
            const name = (current.id as Node | null)?.name as string | undefined;
            if (name && /^[A-Z]/.test(name)) {
              const body = current.body as Node;
              componentBodies.set(body.start, body);
              return;
            }
            continue;
          }
          if (current.type !== "ArrowFunctionExpression" && current.type !== "FunctionExpression") continue;
          const body = current.body as Node;
          let parentIndex = index - 1;
          if (ancestors[parentIndex]?.type === "CallExpression") parentIndex -= 1;
          const parent = ancestors[parentIndex];
          const parentName = parent?.type === "VariableDeclarator" ? (parent.id as Node) : null;
          if (parentName?.type === "Identifier" && /^[A-Z]/.test(parentName.name as string)) {
            componentBodies.set(body.start, body);
            return;
          }
        }
      }

      /** Keep the source template and the evaluated substitutions separate until display. */
      function addExpression(node: Node) {
        const text = expressionText(node);
        if (text === null || !containsEnglish(text)) return;
        let value = `${helper}(${JSON.stringify(text)})`;
        if (node.type === "TemplateLiteral") {
          // Coerce each substitution in source order, as native template interpolation does.
          const values = (node.expressions as Node[]).map((expr) =>
            "`${(" + source.slice(expr.start, expr.end) + ")}`");
          // Only English suffixes proven by the AST may disappear in a translated message.
          const suffixPositions: number[] = [];
          const quasis = node.quasis as Node[];
          (node.expressions as Node[]).forEach((expr, index) => {
            if (expr.type !== "ConditionalExpression" || !/[a-z]$/i.test(quasiText(quasis[index]))) return;
            const branches = [expr.consequent, expr.alternate] as Node[];
            if (branches.every(branch => branch.type === "Literal") &&
                branches.some(branch => branch.value === "") && branches.some(branch => branch.value === "s")) {
              suffixPositions.push(index + 1);
            }
          });
          const suffixes = suffixPositions.length ? ", " + JSON.stringify(suffixPositions) : "";
          value = `${helper}(${JSON.stringify(text)}, [${values.join(", ")}]${suffixes})`;
        }
        replacements.set(node.start, { end: node.end, value });
        markComponentOwner();
      }

      function collectRenderedExpression(node: Node) {
        if (isTranslationCall(node)) return;
        // Translate an option only if its exact object and field came from a
        // literal display definition. A user record with the same label stays raw.
        // A final optional read may follow a search returning no match. Keep
        // the receiver single-evaluation and leave computed keys and call chains alone.
        if (node.type === "ChainExpression") {
          const member = node.expression as Node;
          const property = member.property as Node | undefined;
          if (member.type === "MemberExpression" && member.optional && !member.computed &&
              typeof property?.name === "string" && displayField.test(property.name)) {
            const receiver = member.object as Node;
            replacements.set(node.start, {
              end: node.end,
              value: `${read}((${source.slice(receiver.start, receiver.end)}) ?? {}, ${JSON.stringify(property.name)})`,
            });
            markComponentOwner();
          }
          return;
        }
        if (node.type === "MemberExpression" && !node.optional && (node.object as Node).type !== "Super") {
          const object = node.object as Node, property = node.property as Node;
          const field = node.computed ? property.value : property.name;
          const owner = object.type === "Identifier" ? object.name : null;
          if ((typeof field === "string" && displayField.test(field)) ||
              (node.computed && typeof owner === "string" && labelMapName.test(owner))) {
            const key = node.computed ? source.slice(property.start, property.end) : JSON.stringify(field);
            replacements.set(node.start, { end: node.end, value: `${read}((${source.slice(object.start, object.end)}), ${key})` });
            markComponentOwner();
          }
          return;
        }
        if (expressionText(node) !== null) {
          addExpression(node);
          return;
        }
        if (node.type === "JSXElement" || node.type === "JSXFragment") return;
        if (transparentWrappers.has(node.type)) {
          collectRenderedExpression(node.expression as Node);
          return;
        }
        if (node.type === "ConditionalExpression") {
          collectRenderedExpression(node.consequent as Node);
          collectRenderedExpression(node.alternate as Node);
          return;
        }
        if (node.type === "LogicalExpression") {
          if (node.operator !== "&&") collectRenderedExpression(node.left as Node);
          collectRenderedExpression(node.right as Node);
          return;
        }
        if (node.type === "BinaryExpression" && node.operator === "+") {
          collectRenderedExpression(node.left as Node);
          collectRenderedExpression(node.right as Node);
          return;
        }
        if (node.type === "ArrayExpression") {
          for (const element of node.elements as Array<Node | null>) {
            if (element && element.type !== "SpreadElement") collectRenderedExpression(element);
          }
        }
      }

      /** Visit display positions while leaving editor contents and provider data untouched. */
      function visit(node: Node) {
        if (isInsideSkippedElement(node)) return;
        if (displayValues.has(node)) collectRenderedExpression(node);
        const displayed = displayReturn(node, ancestors);
        if (displayed) collectRenderedExpression(displayed);
        if (node.type === "AssignmentPattern" && isComponentDisplayDefault(node, ancestors)) {
          collectRenderedExpression(node.right as Node);
        }
        // Formatting helpers often read a built-in status map before their caller
        // renders the result. Restrict these reads to functions producing display text.
        if (node.type === "MemberExpression" && node.computed && (node.object as Node).type === "Identifier" &&
            labelMapName.test(String((node.object as Node).name)) && !replacements.has(node.start)) {
          const fn = ancestors.findLast(a => /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(a.type));
          const name = fn && (fn.id as Node | undefined)?.name;
          if (typeof name === "string" && /^(?:format|humanize|describe)|(?:Label|Title|Description|Summary|Caption|Separator)$/.test(name)) {
            const parent = ancestors.at(-1);
            if (parent?.type !== "UpdateExpression" && !(parent?.type === "AssignmentExpression" && parent.left === node)) {
              collectRenderedExpression(node);
            }
          }
        }
        if (node.type === "ObjectExpression") {
          const fields = staticDisplayFields(node, ancestors);
          if (fields.length) {
            registrations.push([node.start, { end: node.start, value: `${register}(` }]);
            registrations.push([node.end, { end: node.end, value: `, ${JSON.stringify(fields.map(f => f.key))})` }]);
          }
        }
        if (node.type === "CallExpression") {
          if (isTranslationCall(node)) return;
          const name = callName(node.callee as Node);
          if (userFeedbackCalls.test(name)) {
            // prompt() also accepts an initial field value and toast calls may have options.
            const [message] = node.arguments as Node[];
            if (message?.type === "ObjectExpression" && /^(?:addToast|pushToast|showToast|toast)$/.test(name)) {
              for (const field of message.properties as Node[]) {
                if (field.type !== "Property" || field.computed) continue;
                const key = field.key as Node;
                if (["title", "body", "description"].includes(String(key.name ?? key.value))) {
                  collectRenderedExpression(field.value as Node);
                }
              }
            } else if (message) {
              collectRenderedExpression(message);
            }
          }
        }

        if (node.type === "JSXText") {
          // Like TypeScript's getStart(), leading whitespace stays outside the replacement.
          const raw = source.slice(node.start, node.end);
          const start = node.start + (raw.length - raw.trimStart().length);
          const text = cleanJsxText(decodeJsxEntities(source.slice(start, node.end)));
          if (containsEnglish(text)) {
            replacements.set(start, {
              end: node.end,
              value: `{${helper}(${JSON.stringify(text)})}`,
            });
            markComponentOwner();
          }
        }

        if (node.type === "JSXAttribute") {
          const nameNode = node.name as Node;
          const name = source.slice(nameNode.start, nameNode.end);
          const value = node.value as Node | null;
          if (isDisplayAttribute(name, (ancestors.at(-1)?.name as Node | undefined)?.name) && value) {
            if (value.type === "Literal" && typeof value.value === "string") {
              const text = decodeJsxEntities(source.slice(value.start + 1, value.end - 1));
              if (containsEnglish(text)) {
                replacements.set(value.start, {
                  end: value.end,
                  value: `{${helper}(${JSON.stringify(text)})}`,
                });
                markComponentOwner();
              }
            } else if (value.type === "JSXExpressionContainer" && (value.expression as Node).type !== "JSXEmptyExpression") {
              ancestors.push(node, value);
              collectRenderedExpression(value.expression as Node);
              ancestors.length -= 2;
            }
          }
        } else if (
          node.type === "JSXExpressionContainer" &&
          (node.expression as Node).type !== "JSXEmptyExpression" &&
          ancestors[ancestors.length - 1]?.type !== "JSXAttribute"
        ) {
          ancestors.push(node);
          collectRenderedExpression(node.expression as Node);
          ancestors.pop();
        }

        // A replaced template owns its source range, including any nested expressions.
        if (replacements.get(node.start)?.end === node.end) return;
        ancestors.push(node);
        for (const child of children(node)) visit(child);
        ancestors.pop();
      }

      visit(program);
      if (!replacements.size && !registrations.length) return null;

      const edits = [...replacements, ...registrations];
      for (const body of componentBodies.values()) {
        if (body.type === "BlockStatement") {
          const position = afterDirectives(body, body.start + 1);
          edits.push([position, { end: position, value: `\n${localeHook}();` }]);
        } else {
          // Keep the expression body (and any enclosing parentheses) intact.
          edits.push([body.start, { end: body.start, value: `(${localeHook}(), ` }]);
          edits.push([body.end, { end: body.end, value: ")" }]);
        }
      }

      const importPosition = afterDirectives(program, 0);
      edits.push([importPosition, {
        end: importPosition,
        value: `\nimport { translateUiLiteral as ${helper}, useUiLiteralLocale as ${localeHook}, registerUiDisplay as ${register}, readUiDisplay as ${read} } from "@/i18n/LegacyLiteralLocalizer";\n`,
      }]);
      let code = source;
      for (const [start, replacement] of edits.sort((left, right) => right[0] - left[0] || right[1].end - left[1].end)) {
        code = `${code.slice(0, start)}${replacement.value}${code.slice(replacement.end)}`;
      }
      return { code, map: null };
    },
  };
}
