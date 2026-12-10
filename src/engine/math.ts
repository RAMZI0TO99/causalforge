/**
 * Safe mathematical expression parser and flat RPN bytecode compiler/evaluator.
 * Zero eval() or dynamic code generation. All numeric ops use guarded IEEE-754 float64.
 */

export const MAX_EXPR_LENGTH = 300;
export const MAX_AST_DEPTH = 20;
export const MAX_AST_NODES = 80;
const CLAMP_MAGNITUDE = 1e12;

export const ALLOWED_FUNCTIONS: Record<string, number> = {
  min: 2,
  max: 2,
  clamp: 3,
  abs: 1,
  sqrt: 1,
  exp: 1,
  log: 1,
  tanh: 1,
};

type TokenType = "num" | "id" | "op" | "lparen" | "rparen" | "comma" | "eof";

interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

export type ExprNode =
  | { kind: "num"; value: number }
  | { kind: "id"; name: string }
  | { kind: "unary"; op: "+" | "-"; arg: ExprNode }
  | { kind: "binary"; op: "+" | "-" | "*" | "/" | "^"; left: ExprNode; right: ExprNode }
  | { kind: "call"; fn: string; args: ExprNode[] };

export class MathParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MathParseError";
  }
}

function tokenize(raw: string): Token[] {
  if (raw.length === 0 || raw.length > MAX_EXPR_LENGTH) {
    throw new MathParseError(`Expression length must be between 1 and ${MAX_EXPR_LENGTH} chars`);
  }
  const src = raw.replace(/\*\*/g, "^");
  const tokens: Token[] = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++;
      continue;
    }
    if ((ch >= "0" && ch <= "9") || (ch === "." && i + 1 < src.length && src[i + 1] >= "0" && src[i + 1] <= "9")) {
      const start = i;
      let sawDot = false;
      while (i < src.length && ((src[i] >= "0" && src[i] <= "9") || src[i] === ".")) {
        if (src[i] === ".") {
          if (sawDot) throw new MathParseError(`Invalid number at position ${i}`);
          sawDot = true;
        }
        i++;
      }
      if (i < src.length && (src[i] === "e" || src[i] === "E")) {
        i++;
        if (i < src.length && (src[i] === "+" || src[i] === "-")) i++;
        const expStart = i;
        while (i < src.length && src[i] >= "0" && src[i] <= "9") i++;
        if (i === expStart) throw new MathParseError(`Invalid scientific notation at position ${start}`);
      }
      const numStr = src.slice(start, i);
      const val = Number(numStr);
      if (!Number.isFinite(val)) throw new MathParseError(`Non-finite number '${numStr}'`);
      tokens.push({ type: "num", value: numStr, pos: start });
      continue;
    }
    if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_") {
      const start = i;
      while (
        i < src.length &&
        ((src[i] >= "a" && src[i] <= "z") ||
          (src[i] >= "A" && src[i] <= "Z") ||
          (src[i] >= "0" && src[i] <= "9") ||
          src[i] === "_")
      ) {
        i++;
      }
      tokens.push({ type: "id", value: src.slice(start, i), pos: start });
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "^") {
      tokens.push({ type: "op", value: ch, pos: i });
      i++;
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "lparen", value: ch, pos: i });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen", value: ch, pos: i });
      i++;
      continue;
    }
    if (ch === ",") {
      tokens.push({ type: "comma", value: ch, pos: i });
      i++;
      continue;
    }
    throw new MathParseError(`Disallowed character '${ch}' at position ${i}`);
  }

  tokens.push({ type: "eof", value: "", pos: src.length });
  return tokens;
}

export function parseExpression(raw: string): ExprNode {
  const tokens = tokenize(raw);
  let idx = 0;
  let nodeCount = 0;

  const peek = () => tokens[idx];
  const consume = () => tokens[idx++];

  const trackNode = <T extends ExprNode>(node: T, depth: number): T => {
    if (depth > MAX_AST_DEPTH) {
      throw new MathParseError(`Expression nesting exceeds max depth (${MAX_AST_DEPTH})`);
    }
    nodeCount++;
    if (nodeCount > MAX_AST_NODES) {
      throw new MathParseError(`Expression exceeds max node count (${MAX_AST_NODES})`);
    }
    return node;
  };

  // Precedence: addSub < mulDiv < unary < power (right-associative) < primary
  // Depth tracks actual AST/parenthesis/call nesting (not zero-op precedence fall-throughs)
  function parseAddSub(depth: number): ExprNode {
    if (depth > MAX_AST_DEPTH) {
      throw new MathParseError(`Expression nesting exceeds max depth (${MAX_AST_DEPTH})`);
    }
    let left = parseMulDiv(depth);
    while (peek().type === "op" && (peek().value === "+" || peek().value === "-")) {
      const op = consume().value as "+" | "-";
      const right = parseMulDiv(depth);
      left = trackNode({ kind: "binary", op, left, right }, depth);
    }
    return left;
  }

  function parseMulDiv(depth: number): ExprNode {
    let left = parseUnary(depth);
    while (peek().type === "op" && (peek().value === "*" || peek().value === "/")) {
      const op = consume().value as "*" | "/";
      const right = parseUnary(depth);
      left = trackNode({ kind: "binary", op, left, right }, depth);
    }
    return left;
  }

  function parseUnary(depth: number): ExprNode {
    if (peek().type === "op" && (peek().value === "+" || peek().value === "-")) {
      const op = consume().value as "+" | "-";
      const arg = parseUnary(depth + 1);
      return trackNode({ kind: "unary", op, arg }, depth);
    }
    return parsePower(depth);
  }

  function parsePower(depth: number): ExprNode {
    const base = parsePrimary(depth);
    if (peek().type === "op" && peek().value === "^") {
      consume();
      // Allow unary exponent like x^-2 while keeping -x^2 = -(x^2)
      const exp = parseUnary(depth + 1);
      return trackNode({ kind: "binary", op: "^", left: base, right: exp }, depth);
    }
    return base;
  }

  function parsePrimary(depth: number): ExprNode {
    const tok = peek();
    if (tok.type === "num") {
      consume();
      return trackNode({ kind: "num", value: Number(tok.value) }, depth);
    }
    if (tok.type === "id") {
      consume();
      if (peek().type === "lparen") {
        const fnName = tok.value;
        const expectedArity = ALLOWED_FUNCTIONS[fnName];
        if (expectedArity === undefined) {
          throw new MathParseError(`Disallowed function '${fnName}'`);
        }
        consume(); // '('
        const args: ExprNode[] = [];
        if (peek().type !== "rparen") {
          args.push(parseAddSub(depth + 1));
          while (peek().type === "comma") {
            consume();
            args.push(parseAddSub(depth + 1));
          }
        }
        if (peek().type !== "rparen") {
          throw new MathParseError(`Expected ')' after arguments to '${fnName}'`);
        }
        consume(); // ')'
        if (args.length !== expectedArity) {
          throw new MathParseError(
            `Function '${fnName}' expects ${expectedArity} argument(s), got ${args.length}`
          );
        }
        return trackNode({ kind: "call", fn: fnName, args }, depth);
      }
      return trackNode({ kind: "id", name: tok.value }, depth);
    }
    if (tok.type === "lparen") {
      consume();
      const inner = parseAddSub(depth + 1);
      if (peek().type !== "rparen") {
        throw new MathParseError(`Missing closing ')' at position ${peek().pos}`);
      }
      consume();
      return inner;
    }
    throw new MathParseError(`Unexpected token '${tok.value || "EOF"}' at position ${tok.pos}`);
  }

  const ast = parseAddSub(1);
  if (peek().type !== "eof") {
    throw new MathParseError(`Unexpected trailing token '${peek().value}' at position ${peek().pos}`);
  }
  return ast;
}

export function extractIdentifiers(node: ExprNode, out = new Set<string>()): Set<string> {
  switch (node.kind) {
    case "num":
      return out;
    case "id":
      out.add(node.name);
      return out;
    case "unary":
      return extractIdentifiers(node.arg, out);
    case "binary":
      extractIdentifiers(node.left, out);
      return extractIdentifiers(node.right, out);
    case "call":
      for (const a of node.args) extractIdentifiers(a, out);
      return out;
  }
}

// Flat RPN bytecode for <1ms RK4 simulation in browser & Node
export const enum OpCode {
  PushConst = 0,
  LoadReg = 1,
  Neg = 2,
  Add = 3,
  Sub = 4,
  Mul = 5,
  Div = 6,
  Pow = 7,
  FnMin = 8,
  FnMax = 9,
  FnClamp = 10,
  FnAbs = 11,
  FnSqrt = 12,
  FnExp = 13,
  FnLog = 14,
  FnTanh = 15,
}

export interface RpnProgram {
  ops: Uint8Array;
  operands: Float64Array; // const value for PushConst, register index for LoadReg
  maxStack: number;
}

export function compileToRpn(ast: ExprNode, symbolIndex: Map<string, number>): RpnProgram {
  const ops: number[] = [];
  const operands: number[] = [];

  function emit(op: OpCode, operand = 0) {
    ops.push(op);
    operands.push(operand);
  }

  function walk(node: ExprNode) {
    switch (node.kind) {
      case "num":
        emit(OpCode.PushConst, node.value);
        break;
      case "id": {
        const idx = symbolIndex.get(node.name);
        if (idx === undefined) {
          throw new MathParseError(`Unknown identifier '${node.name}'`);
        }
        emit(OpCode.LoadReg, idx);
        break;
      }
      case "unary":
        walk(node.arg);
        if (node.op === "-") emit(OpCode.Neg);
        break;
      case "binary":
        walk(node.left);
        walk(node.right);
        if (node.op === "+") emit(OpCode.Add);
        else if (node.op === "-") emit(OpCode.Sub);
        else if (node.op === "*") emit(OpCode.Mul);
        else if (node.op === "/") emit(OpCode.Div);
        else emit(OpCode.Pow);
        break;
      case "call":
        for (const a of node.args) walk(a);
        switch (node.fn) {
          case "min":
            emit(OpCode.FnMin);
            break;
          case "max":
            emit(OpCode.FnMax);
            break;
          case "clamp":
            emit(OpCode.FnClamp);
            break;
          case "abs":
            emit(OpCode.FnAbs);
            break;
          case "sqrt":
            emit(OpCode.FnSqrt);
            break;
          case "exp":
            emit(OpCode.FnExp);
            break;
          case "log":
            emit(OpCode.FnLog);
            break;
          case "tanh":
            emit(OpCode.FnTanh);
            break;
          default:
            throw new MathParseError(`Unsupported function '${node.fn}'`);
        }
        break;
    }
  }

  walk(ast);
  return {
    ops: new Uint8Array(ops),
    operands: new Float64Array(operands),
    maxStack: Math.max(8, ops.length + 2),
  };
}

export interface EvalCounters {
  divisionGuards: number;
  domainGuards: number;
}

const SHARED_STACK = new Float64Array(256);

function clampFinite(v: number): number {
  if (!Number.isFinite(v)) return v > 0 ? CLAMP_MAGNITUDE : -CLAMP_MAGNITUDE;
  if (v > CLAMP_MAGNITUDE) return CLAMP_MAGNITUDE;
  if (v < -CLAMP_MAGNITUDE) return -CLAMP_MAGNITUDE;
  return v;
}

export function evalRpn(program: RpnProgram, regs: Float64Array, counters: EvalCounters): number {
  const { ops, operands } = program;
  const stack = SHARED_STACK;
  let sp = 0;

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    switch (op) {
      case OpCode.PushConst:
        stack[sp++] = operands[i];
        break;
      case OpCode.LoadReg:
        stack[sp++] = regs[operands[i]];
        break;
      case OpCode.Neg:
        stack[sp - 1] = -stack[sp - 1];
        break;
      case OpCode.Add: {
        const b = stack[--sp];
        stack[sp - 1] = clampFinite(stack[sp - 1] + b);
        break;
      }
      case OpCode.Sub: {
        const b = stack[--sp];
        stack[sp - 1] = clampFinite(stack[sp - 1] - b);
        break;
      }
      case OpCode.Mul: {
        const b = stack[--sp];
        stack[sp - 1] = clampFinite(stack[sp - 1] * b);
        break;
      }
      case OpCode.Div: {
        const b = stack[--sp];
        const a = stack[sp - 1];
        if (Math.abs(b) < 1e-9) {
          counters.divisionGuards++;
          const safeDenom = b < 0 ? -1e-9 : 1e-9;
          stack[sp - 1] = clampFinite(a / safeDenom);
        } else {
          stack[sp - 1] = clampFinite(a / b);
        }
        break;
      }
      case OpCode.Pow: {
        const rawExp = stack[--sp];
        const base = stack[sp - 1];
        const exp = Math.max(-20, Math.min(20, rawExp));
        if (exp !== rawExp) counters.domainGuards++;
        if ((base < 0 && !Number.isInteger(exp)) || (base === 0 && exp <= 0)) {
          counters.domainGuards++;
          stack[sp - 1] = 0;
        } else {
          const r = Math.pow(base, exp);
          if (!Number.isFinite(r)) {
            counters.domainGuards++;
            stack[sp - 1] = clampFinite(r);
          } else {
            stack[sp - 1] = clampFinite(r);
          }
        }
        break;
      }
      case OpCode.FnMin: {
        const b = stack[--sp];
        const a = stack[sp - 1];
        stack[sp - 1] = a < b ? a : b;
        break;
      }
      case OpCode.FnMax: {
        const b = stack[--sp];
        const a = stack[sp - 1];
        stack[sp - 1] = a > b ? a : b;
        break;
      }
      case OpCode.FnClamp: {
        const hi = stack[--sp];
        const lo = stack[--sp];
        const x = stack[sp - 1];
        const low = lo <= hi ? lo : hi;
        const high = lo <= hi ? hi : lo;
        stack[sp - 1] = x < low ? low : x > high ? high : x;
        break;
      }
      case OpCode.FnAbs:
        stack[sp - 1] = Math.abs(stack[sp - 1]);
        break;
      case OpCode.FnSqrt: {
        const x = stack[sp - 1];
        if (x < 0) {
          counters.domainGuards++;
          stack[sp - 1] = 0;
        } else {
          stack[sp - 1] = Math.sqrt(x);
        }
        break;
      }
      case OpCode.FnExp: {
        const x = stack[sp - 1];
        const clamped = x < -30 ? -30 : x > 30 ? 30 : x;
        if (clamped !== x) counters.domainGuards++;
        stack[sp - 1] = clampFinite(Math.exp(clamped));
        break;
      }
      case OpCode.FnLog: {
        const x = stack[sp - 1];
        if (x <= 1e-9) {
          counters.domainGuards++;
          stack[sp - 1] = Math.log(1e-9);
        } else {
          stack[sp - 1] = Math.log(x);
        }
        break;
      }
      case OpCode.FnTanh:
        stack[sp - 1] = Math.tanh(stack[sp - 1]);
        break;
    }
  }
  return stack[0] ?? 0;
}
