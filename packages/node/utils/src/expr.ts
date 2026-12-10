// SPDX-License-Identifier: MIT
// Copyright (c) 2026-present Koishi-CE contributors.

/**
 * 安全、无代码执行的轻量表达式求值器（手写词法分析 + 递归下降 AST 解析）。
 *
 * 专用于配置模板插值（`interpolate` / `${{ expr }}` / `$if`），彻底替代
 * `new Function` / `with` / `eval`：
 * - 仅允许读取 `context` 及其子对象的自有属性（强制 `Object.hasOwn`），
 *   禁止访问 `__proto__`、`constructor`、`prototype` 及任何函数值；
 * - 支持字面量（字符串、数字、布尔、`null`、`undefined`）、
 *   属性访问（`.` / `?.` / `[]` / `?.[]`）、括号分组、
 *   一元运算符（`!`、`+`、`-`）、关系与相等比较（`<`、`<=`、`>`、`>=`、
 *   `==`、`!=`、`===`、`!==`）、逻辑运算符（`&&`、`||`、`??`）与三元（`? :`）；
 * - 严格禁止函数调用 `()`、`new`、赋值、模板字面量、对象/数组构造及任何全局逃逸。
 */

/** 禁止访问的原型链保留键 */
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** 禁止作为顶层标识符使用的 JS 关键字（防止语法歧义或伪装执行） */
const FORBIDDEN_IDENTIFIERS = new Set([
    "new",
    "delete",
    "typeof",
    "void",
    "in",
    "instanceof",
    "function",
    "class",
    "return",
    "this",
    "super",
    "import",
    "export",
    "await",
    "yield",
    "throw",
    "try",
    "catch",
    "finally",
    "var",
    "let",
    "const",
    "with",
]);

/** 最大 AST 嵌套深度（防畸形超深表达式触发栈溢出） */
const MAX_AST_DEPTH = 64;

type OperatorToken =
    | "!"
    | "+"
    | "-"
    | "&&"
    | "||"
    | "??"
    | "==="
    | "!=="
    | "=="
    | "!="
    | "<="
    | ">="
    | "<"
    | ">"
    | "?"
    | ":"
    | "?."
    | "."
    | "("
    | ")"
    | "["
    | "]";

type Token =
    | { type: "number"; value: number }
    | { type: "string"; value: string }
    | { type: "ident"; value: string }
    | { type: "op"; value: OperatorToken }
    | { type: "eof" };

type BinaryOp =
    | "&&"
    | "||"
    | "??"
    | "==="
    | "!=="
    | "=="
    | "!="
    | "<="
    | ">="
    | "<"
    | ">";

type ExprNode =
    | {
          type: "literal";
          value: string | number | boolean | null | undefined;
      }
    | { type: "identifier"; name: string }
    | {
          type: "member";
          object: ExprNode;
          property: ExprNode;
          computed: boolean;
          optional: boolean;
      }
    | {
          type: "unary";
          operator: "!" | "+" | "-";
          argument: ExprNode;
      }
    | {
          type: "binary";
          operator: BinaryOp;
          left: ExprNode;
          right: ExprNode;
      }
    | {
          type: "conditional";
          test: ExprNode;
          consequent: ExprNode;
          alternate: ExprNode;
      };

function isIdentStart(ch: string): boolean {
    return (
        (ch >= "a" && ch <= "z") ||
        (ch >= "A" && ch <= "Z") ||
        ch === "_" ||
        ch === "$"
    );
}

function isIdentPart(ch: string): boolean {
    return isIdentStart(ch) || (ch >= "0" && ch <= "9");
}

function isDigit(ch: string): boolean {
    return ch >= "0" && ch <= "9";
}

function isWhitespace(ch: string): boolean {
    return (
        ch === " " ||
        ch === "\t" ||
        ch === "\n" ||
        ch === "\r" ||
        ch === "\f" ||
        ch === "\v"
    );
}

/** 词法分析：将表达式字符串拆分为 token 流，遇到不支持的字符立即抛错 */
function tokenize(source: string): Token[] {
    const tokens: Token[] = [];
    let i = 0;
    const len = source.length;

    while (i < len) {
        const ch = source.charAt(i);
        if (isWhitespace(ch)) {
            i++;
            continue;
        }

        // 字符串字面量（单引号或双引号）
        if (ch === "'" || ch === '"') {
            const quote = ch;
            i++;
            let str = "";
            let closed = false;
            while (i < len) {
                const c = source.charAt(i);
                if (c === quote) {
                    i++;
                    closed = true;
                    break;
                }
                if (c === "\\") {
                    i++;
                    if (i >= len) throw new SyntaxError("unterminated escape");
                    const esc = source.charAt(i);
                    switch (esc) {
                        case "n":
                            str += "\n";
                            i++;
                            break;
                        case "r":
                            str += "\r";
                            i++;
                            break;
                        case "t":
                            str += "\t";
                            i++;
                            break;
                        case "b":
                            str += "\b";
                            i++;
                            break;
                        case "f":
                            str += "\f";
                            i++;
                            break;
                        case "v":
                            str += "\v";
                            i++;
                            break;
                        case "0":
                            str += "\0";
                            i++;
                            break;
                        case "\\":
                        case "'":
                        case '"':
                            str += esc;
                            i++;
                            break;
                        case "x": {
                            const hex = source.slice(i + 1, i + 3);
                            if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
                                throw new SyntaxError("invalid hex escape");
                            }
                            str += String.fromCharCode(
                                Number.parseInt(hex, 16),
                            );
                            i += 3;
                            break;
                        }
                        case "u": {
                            const hex = source.slice(i + 1, i + 5);
                            if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
                                throw new SyntaxError("invalid unicode escape");
                            }
                            str += String.fromCharCode(
                                Number.parseInt(hex, 16),
                            );
                            i += 5;
                            break;
                        }
                        default:
                            str += esc;
                            i++;
                            break;
                    }
                } else {
                    str += c;
                    i++;
                }
            }
            if (!closed) {
                throw new SyntaxError("unterminated string literal");
            }
            tokens.push({ type: "string", value: str });
            continue;
        }

        // 数字字面量（整数、小数、科学计数法）
        if (
            isDigit(ch) ||
            (ch === "." && i + 1 < len && isDigit(source.charAt(i + 1)))
        ) {
            const start = i;
            while (i < len && isDigit(source.charAt(i))) i++;
            if (i < len && source.charAt(i) === ".") {
                i++;
                while (i < len && isDigit(source.charAt(i))) i++;
            }
            if (
                i < len &&
                (source.charAt(i) === "e" || source.charAt(i) === "E")
            ) {
                i++;
                if (
                    i < len &&
                    (source.charAt(i) === "+" || source.charAt(i) === "-")
                ) {
                    i++;
                }
                const expStart = i;
                while (i < len && isDigit(source.charAt(i))) i++;
                if (i === expStart) {
                    throw new SyntaxError("invalid exponent");
                }
            }
            const raw = source.slice(start, i);
            const num = Number(raw);
            if (Number.isNaN(num)) {
                throw new SyntaxError(`invalid number: ${raw}`);
            }
            tokens.push({ type: "number", value: num });
            continue;
        }

        // 标识符 / 关键字
        if (isIdentStart(ch)) {
            const start = i;
            i++;
            while (i < len && isIdentPart(source.charAt(i))) i++;
            tokens.push({
                type: "ident",
                value: source.slice(start, i),
            });
            continue;
        }

        // 三字符运算符
        const three = source.slice(i, i + 3);
        if (three === "===" || three === "!==") {
            tokens.push({ type: "op", value: three });
            i += 3;
            continue;
        }

        // 双字符运算符
        const two = source.slice(i, i + 2);
        if (
            two === "&&" ||
            two === "||" ||
            two === "??" ||
            two === "==" ||
            two === "!=" ||
            two === "<=" ||
            two === ">="
        ) {
            tokens.push({ type: "op", value: two });
            i += 2;
            continue;
        }
        if (two === "?." && !(i + 2 < len && isDigit(source.charAt(i + 2)))) {
            tokens.push({ type: "op", value: "?." });
            i += 2;
            continue;
        }

        // 单字符运算符与定界符
        if (
            ch === "!" ||
            ch === "+" ||
            ch === "-" ||
            ch === "<" ||
            ch === ">" ||
            ch === "?" ||
            ch === ":" ||
            ch === "." ||
            ch === "(" ||
            ch === ")" ||
            ch === "[" ||
            ch === "]"
        ) {
            tokens.push({ type: "op", value: ch });
            i++;
            continue;
        }

        throw new SyntaxError(`unexpected token: ${ch}`);
    }

    tokens.push({ type: "eof" });
    return tokens;
}

/** 递归下降解析器 */
class Parser {
    private pos = 0;
    private depth = 0;
    private readonly tokens: Token[];

    constructor(tokens: Token[]) {
        this.tokens = tokens;
    }

    private peek(): Token {
        return this.tokens[this.pos] ?? { type: "eof" };
    }

    private consume(): Token {
        const token = this.peek();
        if (this.pos < this.tokens.length) this.pos++;
        return token;
    }

    private matchOp(op: OperatorToken): boolean {
        const tok = this.peek();
        if (tok.type === "op" && tok.value === op) {
            this.pos++;
            return true;
        }
        return false;
    }

    private enter(): void {
        this.depth++;
        if (this.depth > MAX_AST_DEPTH) {
            throw new RangeError("expression nesting limit exceeded");
        }
    }

    private leave(): void {
        this.depth--;
    }

    parse(): ExprNode {
        const node = this.parseConditional();
        if (this.peek().type !== "eof") {
            throw new SyntaxError("unexpected trailing token");
        }
        return node;
    }

    private parseConditional(): ExprNode {
        this.enter();
        try {
            const test = this.parseNullish();
            if (this.matchOp("?")) {
                const consequent = this.parseConditional();
                if (!this.matchOp(":")) {
                    throw new SyntaxError("expected ':' in conditional");
                }
                const alternate = this.parseConditional();
                return {
                    type: "conditional",
                    test,
                    consequent,
                    alternate,
                };
            }
            return test;
        } finally {
            this.leave();
        }
    }

    private parseNullish(): ExprNode {
        let left = this.parseLogicalOr();
        while (this.matchOp("??")) {
            const right = this.parseLogicalOr();
            left = {
                type: "binary",
                operator: "??",
                left,
                right,
            };
        }
        return left;
    }

    private parseLogicalOr(): ExprNode {
        let left = this.parseLogicalAnd();
        while (this.matchOp("||")) {
            const right = this.parseLogicalAnd();
            left = {
                type: "binary",
                operator: "||",
                left,
                right,
            };
        }
        return left;
    }

    private parseLogicalAnd(): ExprNode {
        let left = this.parseEquality();
        while (this.matchOp("&&")) {
            const right = this.parseEquality();
            left = {
                type: "binary",
                operator: "&&",
                left,
                right,
            };
        }
        return left;
    }

    private parseEquality(): ExprNode {
        let left = this.parseRelational();
        for (;;) {
            const tok = this.peek();
            if (
                tok.type === "op" &&
                (tok.value === "===" ||
                    tok.value === "!==" ||
                    tok.value === "==" ||
                    tok.value === "!=")
            ) {
                this.consume();
                const right = this.parseRelational();
                left = {
                    type: "binary",
                    operator: tok.value,
                    left,
                    right,
                };
            } else {
                break;
            }
        }
        return left;
    }

    private parseRelational(): ExprNode {
        let left = this.parseUnary();
        for (;;) {
            const tok = this.peek();
            if (
                tok.type === "op" &&
                (tok.value === "<" ||
                    tok.value === "<=" ||
                    tok.value === ">" ||
                    tok.value === ">=")
            ) {
                this.consume();
                const right = this.parseUnary();
                left = {
                    type: "binary",
                    operator: tok.value,
                    left,
                    right,
                };
            } else {
                break;
            }
        }
        return left;
    }

    private parseUnary(): ExprNode {
        const tok = this.peek();
        if (
            tok.type === "op" &&
            (tok.value === "!" || tok.value === "+" || tok.value === "-")
        ) {
            this.consume();
            this.enter();
            try {
                return {
                    type: "unary",
                    operator: tok.value,
                    argument: this.parseUnary(),
                };
            } finally {
                this.leave();
            }
        }
        return this.parseMember();
    }

    private parseMember(): ExprNode {
        let object = this.parsePrimary();
        for (;;) {
            if (this.matchOp(".")) {
                const prop = this.consume();
                if (prop.type !== "ident") {
                    throw new SyntaxError("expected property name after '.'");
                }
                object = {
                    type: "member",
                    object,
                    property: { type: "literal", value: prop.value },
                    computed: false,
                    optional: false,
                };
            } else if (this.matchOp("?.")) {
                if (this.matchOp("[")) {
                    const property = this.parseConditional();
                    if (!this.matchOp("]")) {
                        throw new SyntaxError("expected ']'");
                    }
                    object = {
                        type: "member",
                        object,
                        property,
                        computed: true,
                        optional: true,
                    };
                } else {
                    const prop = this.consume();
                    if (prop.type !== "ident") {
                        throw new SyntaxError(
                            "expected property name after '?.'",
                        );
                    }
                    object = {
                        type: "member",
                        object,
                        property: {
                            type: "literal",
                            value: prop.value,
                        },
                        computed: false,
                        optional: true,
                    };
                }
            } else if (this.matchOp("[")) {
                const property = this.parseConditional();
                if (!this.matchOp("]")) {
                    throw new SyntaxError("expected ']'");
                }
                object = {
                    type: "member",
                    object,
                    property,
                    computed: true,
                    optional: false,
                };
            } else {
                // 明确不允许函数调用 '('
                const next = this.peek();
                if (next.type === "op" && next.value === "(") {
                    throw new SyntaxError("function calls are not allowed");
                }
                break;
            }
        }
        return object;
    }

    private parsePrimary(): ExprNode {
        const tok = this.consume();
        if (tok.type === "number" || tok.type === "string") {
            return { type: "literal", value: tok.value };
        }
        if (tok.type === "ident") {
            if (tok.value === "true") return { type: "literal", value: true };
            if (tok.value === "false") return { type: "literal", value: false };
            if (tok.value === "null") return { type: "literal", value: null };
            if (tok.value === "undefined")
                return { type: "literal", value: undefined };
            if (FORBIDDEN_IDENTIFIERS.has(tok.value)) {
                throw new SyntaxError(`forbidden identifier: ${tok.value}`);
            }
            return { type: "identifier", name: tok.value };
        }
        if (tok.type === "op" && tok.value === "(") {
            const expr = this.parseConditional();
            if (!this.matchOp(")")) {
                throw new SyntaxError("expected ')'");
            }
            return expr;
        }
        throw new SyntaxError("unexpected token in primary");
    }
}

/** 仅允许原始值参与数值/关系强制转换，避免触发对象的 valueOf / toString */
function assertPrimitive(value: unknown): void {
    if (
        value !== null &&
        (typeof value === "object" || typeof value === "function")
    ) {
        throw new TypeError("non-primitive operand");
    }
}

/** 安全读取对象自有属性，拦截原型链与函数值 */
function readOwnProperty(target: unknown, rawKey: unknown): unknown {
    assertPrimitive(rawKey);
    const key = String(rawKey);
    if (FORBIDDEN_KEYS.has(key)) {
        throw new TypeError(`forbidden property: ${key}`);
    }
    if (target === null || target === undefined) {
        throw new TypeError("cannot read property of nullish");
    }
    if (typeof target === "function") {
        throw new TypeError("cannot read property of function");
    }
    if (typeof target === "string") {
        if (key === "length") return target.length;
        if (/^(?:0|[1-9]\d*)$/.test(key)) {
            const idx = Number(key);
            return idx < target.length ? target[idx] : undefined;
        }
        return undefined;
    }
    if (typeof target !== "object") {
        return undefined;
    }
    if (!Object.hasOwn(target, key)) {
        return undefined;
    }
    const value = (target as Record<string, unknown>)[key];
    if (typeof value === "function") {
        throw new TypeError("function values are not accessible");
    }
    return value;
}

/** 原始值关系比较（避免 TS null 严格检查与对象隐式转换） */
function compareRelational(
    op: "<" | "<=" | ">" | ">=",
    left: unknown,
    right: unknown,
): boolean {
    assertPrimitive(left);
    assertPrimitive(right);
    if (typeof left === "string" && typeof right === "string") {
        if (op === "<") return left < right;
        if (op === "<=") return left <= right;
        if (op === ">") return left > right;
        return left >= right;
    }
    const l = Number(left);
    const r = Number(right);
    if (op === "<") return l < r;
    if (op === "<=") return l <= r;
    if (op === ">") return l > r;
    return l >= r;
}

/** 对已解析的 AST 求值 */
function evalNode(node: ExprNode, context: object): unknown {
    switch (node.type) {
        case "literal":
            return node.value;

        case "identifier":
            return readOwnProperty(context, node.name);

        case "member": {
            const object = evalNode(node.object, context);
            if (node.optional && (object === null || object === undefined)) {
                return undefined;
            }
            const prop = node.computed
                ? evalNode(node.property, context)
                : (
                      node.property as {
                          type: "literal";
                          value: string;
                      }
                  ).value;
            return readOwnProperty(object, prop);
        }

        case "unary": {
            const arg = evalNode(node.argument, context);
            if (node.operator === "!") return !arg;
            assertPrimitive(arg);
            return node.operator === "+" ? Number(arg) : -Number(arg);
        }

        case "binary": {
            // 逻辑运算符短路求值
            if (node.operator === "&&") {
                const left = evalNode(node.left, context);
                return left ? evalNode(node.right, context) : left;
            }
            if (node.operator === "||") {
                const left = evalNode(node.left, context);
                return left ? left : evalNode(node.right, context);
            }
            if (node.operator === "??") {
                const left = evalNode(node.left, context);
                return left !== null && left !== undefined
                    ? left
                    : evalNode(node.right, context);
            }

            const left = evalNode(node.left, context);
            const right = evalNode(node.right, context);
            switch (node.operator) {
                case "===":
                    return left === right;
                case "!==":
                    return left !== right;
                case "==":
                    assertPrimitive(left);
                    assertPrimitive(right);
                    // biome-ignore lint/suspicious/noDoubleEquals: 安全表达式显式支持 == 运算符
                    return left == right;
                case "!=":
                    assertPrimitive(left);
                    assertPrimitive(right);
                    // biome-ignore lint/suspicious/noDoubleEquals: 安全表达式显式支持 != 运算符
                    return left != right;
                case "<":
                case "<=":
                case ">":
                case ">=":
                    return compareRelational(node.operator, left, right);
                default:
                    return undefined;
            }
        }

        case "conditional": {
            const test = evalNode(node.test, context);
            return test
                ? evalNode(node.consequent, context)
                : evalNode(node.alternate, context);
        }
    }
}

/**
 * 在给定作用域对象上安全求值表达式。
 * 语法错误、禁止访问或运行时异常一律捕获并返回 `undefined`。
 */
export function evaluateExpression(context: object, expr: string): unknown {
    try {
        const tokens = tokenize(expr);
        const ast = new Parser(tokens).parse();
        return evalNode(ast, context);
    } catch {
        return undefined;
    }
}
