/**
 * ESLint rule: a step must not hand a notification back to its caller.
 *
 * `ui.notifications.warn(…)` returns the notification it shows, which is truthy, so a caller that counts or relays
 * results reads a refused step as done (module/error-notices.mjs). A selector on `return` followed by the call saw
 * only the plain form. This rule follows the value instead: from a `return` or an arrow function's concise body,
 * through optional chains, `await`, conditional and logical operands, the last part of a sequence, an assignment and
 * a variable that was given a notification.
 *
 * Two shapes are left alone, since no caller can read the value: a concise arrow handed to a promise's finally, which
 * discards what its callback returns; and one handed to then or catch when the value cannot travel on. That means
 * nothing after it in the chain but catch or finally (a later then would receive it), and the chain's own result is
 * dropped: a statement on its own, possibly awaited, or after `void`.
 *
 * It does not follow a notification through a property, a function call or an alias of `ui.notifications` itself.
 * A variable counts as a notification if any write gives it one, whatever the order of the writes.
 */
const MESSAGE =
  "A notification is truthy, so the caller reads this as done. Return refuse(…), refuseStep(…) or decline(…) from error-notices.mjs.";

/** Methods of Foundry's Notifications that return something other than a notification. */
const NOT_A_NOTICE = new Set(["update", "remove", "has", "clear"]);

const unchained = node => (node?.type === "ChainExpression" ? node.expression : node);

/** `….notifications.warn(…)`, with or without optional chaining, for any method that shows a notification. */
function showsNotification(node) {
  if (node.type !== "CallExpression") return false;
  const callee = unchained(node.callee);
  if (callee.type !== "MemberExpression") return false;
  const owner = unchained(callee.object);
  if (owner.type !== "MemberExpression" || owner.property.name !== "notifications") return false;
  return callee.computed || !NOT_A_NOTICE.has(callee.property.name);
}

const PROMISE_METHODS = new Set(["then", "catch", "finally"]);
/** Promise methods that hand a fulfilled value on without reading it. */
const PASS_THROUGH = new Set(["catch", "finally"]);

/** Whether an arrow is a callback of a promise chain whose result nobody reads. */
function droppedPromiseCallback(arrow) {
  let node = arrow.parent;
  if (node?.type !== "CallExpression" || !node.arguments.includes(arrow)) return false;
  const callee = unchained(node.callee);
  if (callee.type !== "MemberExpression" || callee.computed || !PROMISE_METHODS.has(callee.property.name)) return false;
  if (callee.property.name === "finally") return true;
  // Climb the rest of the chain through optional calls, an `await` of it, and later catch or finally calls, which pass
  // a fulfilled value along untouched. Any other later call (then above all) may read the value.
  for (;;) {
    const parent = node.parent;
    if (parent.type === "ChainExpression" || parent.type === "AwaitExpression") node = parent;
    else if (
      parent.type === "MemberExpression" &&
      parent.object === node &&
      parent.parent.type === "CallExpression" &&
      parent.parent.callee === parent &&
      !parent.computed &&
      PASS_THROUGH.has(parent.property.name)
    )
      node = parent.parent;
    else
      return parent.type === "ExpressionStatement" || (parent.type === "UnaryExpression" && parent.operator === "void");
  }
}

export default {
  meta: {
    type: "problem",
    docs: { description: "A notification must not be returned to a caller." },
    schema: [],
    messages: { returned: MESSAGE }
  },
  create(context) {
    const { sourceCode } = context;

    /** Whether the variable an identifier names was ever given a notification. */
    function holdsNotification(identifier, seen) {
      const variable = sourceCode
        .getScope(identifier)
        .references.find(reference => reference.identifier === identifier)?.resolved;
      if (!variable || seen.has(variable)) return false;
      seen.add(variable);
      // A partial write takes a piece of the value (destructuring, for…of), which is not the notification.
      return variable.references.some(
        reference => reference.writeExpr && !reference.partial && carriers(reference.writeExpr, seen).length > 0
      );
    }

    /** The nodes within an expression that can make its value a notification. */
    function carriers(node, seen = new Set()) {
      switch (node.type) {
        case "CallExpression":
          return showsNotification(node) ? [node] : [];
        case "ChainExpression":
          return carriers(node.expression, seen);
        case "AwaitExpression":
          return carriers(node.argument, seen);
        case "ConditionalExpression":
          return [...carriers(node.consequent, seen), ...carriers(node.alternate, seen)];
        case "LogicalExpression":
          // `a && b` yields a only when a is falsy, which a notification never is.
          return [...(node.operator === "&&" ? [] : carriers(node.left, seen)), ...carriers(node.right, seen)];
        case "SequenceExpression":
          return carriers(node.expressions.at(-1), seen);
        case "AssignmentExpression": {
          if (!["=", "||=", "&&=", "??="].includes(node.operator)) return [];
          // `x ||= y` and `x ??= y` keep x when it already holds a notification.
          const kept = ["||=", "??="].includes(node.operator) ? carriers(node.left, seen) : [];
          return [...kept, ...carriers(node.right, seen)];
        }
        case "Identifier":
          return holdsNotification(node, seen) ? [node] : [];
        default:
          return [];
      }
    }

    const check = node => {
      for (const carrier of carriers(node)) context.report({ node: carrier, messageId: "returned" });
    };
    return {
      ReturnStatement(node) {
        if (node.argument) check(node.argument);
      },
      ArrowFunctionExpression(node) {
        if (node.body.type !== "BlockStatement" && !droppedPromiseCallback(node)) check(node.body);
      }
    };
  }
};
