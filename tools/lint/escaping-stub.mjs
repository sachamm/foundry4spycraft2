/**
 * ESLint rule: a test's stand-in for Foundry's escaper must escape.
 *
 * A stub such as `escapeHTML: String` hands markup back untouched, so the test passes whether or not the code escapes
 * a name on its way into a card. Whatever is given to a property named `escapeHTML`, or to `esc` (the escaper the roll
 * dialogs are handed), must therefore be the shared `escapeHTML` from tools/lib/fake-foundry.mjs, imported under any
 * name, or be read from an `escapeHTML` property that is itself held to this rule. Every other value is reported, one
 * that escapes only some of the characters included.
 *
 * Some browser tests write their page's globals as code in a template string. The rule cannot judge a value there, so
 * it reports any stub: set the shared function on the page instead, after the setup has run.
 *
 * It does not follow a value through a local variable, nor see a property set under a computed name, by Object.assign
 * from an object built elsewhere, or in code held in a quoted string.
 */
const MESSAGE =
  "Use escapeHTML from tools/lib/fake-foundry.mjs: a stub that does not escape as Foundry does hides a missing escape.";

const HELD = new Set(["escapeHTML", "esc"]);
const SHARED = /(^|\/)fake-foundry\.mjs$/;

/** The same property given a value in code held in a template string. */
const HELD_IN_TEXT = /\b(?:escapeHTML|esc)["']?\s*:|\.(?:escapeHTML|esc)\s*(?:\?\?|\|\|)?=(?![=>])/;

const unchained = node => (node?.type === "ChainExpression" ? node.expression : node);
/** The name a property or member is written under, quoted or not; null for a computed one. */
const nameOf = (key, computed) => (key.type === "Literal" ? key.value : computed ? null : key.name);

export default {
  meta: {
    type: "problem",
    docs: { description: "A stub of escapeHTML must be the shared one, which escapes." },
    schema: [],
    messages: { stub: MESSAGE }
  },
  create(context) {
    const { sourceCode } = context;

    /** Whether an identifier is the shared function's import. */
    function isShared(identifier) {
      const variable = sourceCode
        .getScope(identifier)
        .references.find(reference => reference.identifier === identifier)?.resolved;
      return !!variable?.defs.some(({ type, node, parent }) =>
        type === "ImportBinding"
          ? node.imported?.name === "escapeHTML" && SHARED.test(parent.source.value)
          : // The shared file hands out its own.
            identifier.name === "escapeHTML" && SHARED.test(context.filename.replaceAll("\\", "/"))
      );
    }

    function escapes(value) {
      const node = unchained(value);
      if (node.type === "Identifier") return isShared(node);
      return node.type === "MemberExpression" && nameOf(node.property, node.computed) === "escapeHTML";
    }

    const check = value => {
      if (!escapes(value)) context.report({ node: value, messageId: "stub" });
    };
    return {
      "ObjectExpression > Property"(node) {
        if (HELD.has(nameOf(node.key, node.computed))) check(node.value);
      },
      TemplateElement(node) {
        if (HELD_IN_TEXT.test(node.value.raw)) context.report({ node, messageId: "stub" });
      },
      AssignmentExpression(node) {
        const { left } = node;
        if (left.type === "MemberExpression" && HELD.has(nameOf(left.property, left.computed))) check(node.right);
      }
    };
  }
};
