#!/usr/bin/env python3
"""
MAX sandboxed terminal — a *safe* command runner, not an OS shell.

Why not a real shell? The bot process holds DISCORD_TOKEN; an arbitrary shell would let any
user read the environment, exfiltrate the token and own the host. This module only exposes
pure functions: no os module, no process spawning, no arbitrary-code evaluation, no file or network access.

Usage:
    python3 sandbox/terminal.py help
    python3 sandbox/terminal.py calc "2 + 2 * 10"
    python3 sandbox/terminal.py hash "hello"
    python3 sandbox/terminal.py b64 "hello"
    python3 sandbox/terminal.py json '{"a":1,"b":[2,3]}'
    python3 sandbox/terminal.py uuid
    python3 sandbox/terminal.py rand 10 50
    python3 sandbox/terminal.py stats "some text here"

Exit code 0 on success, 1 on a refused/failed command. Output is plain text, <= 2000 chars.
"""
import ast
import base64
import hashlib
import json
import operator
import random
import sys
import uuid as uuidlib

MAX_OUT = 2000

BIN_OPS = {
    ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
    ast.Div: operator.truediv, ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod, ast.Pow: operator.pow,
}
UNARY_OPS = {ast.UAdd: operator.pos, ast.USub: operator.neg}


def safe_eval(node):
    """Evaluate arithmetic only: numbers and operators, nothing else."""
    if isinstance(node, ast.Expression):
        return safe_eval(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in BIN_OPS:
        left, right = safe_eval(node.left), safe_eval(node.right)
        if isinstance(node.op, ast.Pow) and abs(right) > 64:
            raise ValueError("exponent too large")
        return BIN_OPS[type(node.op)](left, right)
    if isinstance(node, ast.UnaryOp) and type(node.op) in UNARY_OPS:
        return UNARY_OPS[type(node.op)](safe_eval(node.operand))
    raise ValueError("only numbers and + - * / // % ** are allowed")


def main(argv):
    if len(argv) < 2:
        print(__doc__.strip()[:MAX_OUT])
        return 1
    cmd, rest = argv[1].lower(), argv[2:]

    if cmd == "help":
        out = "commands: help, calc <expr>, hash <text>, b64 <text>, json <text>, uuid, rand <min> <max>, stats <text>"
    elif cmd == "calc":
        if not rest:
            print("usage: calc <expression>")
            return 1
        try:
            out = str(safe_eval(ast.parse(" ".join(rest), mode="eval")))
        except Exception as exc:  # noqa: BLE001 - report, never crash
            print(f"error: {exc}")
            return 1
    elif cmd == "hash":
        text = " ".join(rest).encode()
        out = "sha256:" + hashlib.sha256(text).hexdigest()[:32]
    elif cmd == "b64":
        out = base64.b64encode(" ".join(rest).encode()).decode()
    elif cmd == "json":
        try:
            out = json.dumps(json.loads(" ".join(rest)), indent=2)
        except json.JSONDecodeError as exc:
            print(f"error: invalid json ({exc.msg})")
            return 1
    elif cmd == "uuid":
        out = str(uuidlib.uuid4())
    elif cmd == "rand":
        low = int(rest[0]) if rest else 1
        high = int(rest[1]) if len(rest) > 1 else 100
        out = str(random.randint(min(low, high), max(low, high)))
    elif cmd == "stats":
        text = " ".join(rest)
        words = [w for w in text.split() if w]
        out = f"chars={len(text)} words={len(words)} lines={text.count(chr(10)) + 1}"
    else:
        print(f"refused: unknown command '{cmd}' (try: help)")
        return 1

    print(out[:MAX_OUT])
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
