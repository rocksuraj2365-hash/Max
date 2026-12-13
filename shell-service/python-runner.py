#!/usr/bin/env python3
"""Restricted Python runner for MAX workspaces.

This is a small computation sandbox, not a general-purpose shell. It deliberately
omits filesystem, process, environment and network APIs.
"""
import ast
import importlib
import sys
import traceback

ALLOWED_MODULES = {
    "math", "statistics", "json", "re", "collections", "itertools",
    "functools", "datetime", "decimal", "fractions", "random", "string",
}
BLOCKED_NAMES = {
    "open", "input", "eval", "exec", "compile", "getattr", "setattr",
    "delattr", "globals", "locals", "vars", "dir", "type", "object",
    "super", "breakpoint", "help", "memoryview", "classmethod",
    "staticmethod", "property", "__builtins__", "__loader__", "__spec__",
    "__file__", "__package__", "__cached__", "__annotations__", "__import__",
}

class Guard(ast.NodeVisitor):
    def visit_Import(self, node):
        for alias in node.names:
            if alias.name.split(".")[0] not in ALLOWED_MODULES:
                raise ValueError("Import blocked: " + alias.name)
        self.generic_visit(node)

    def visit_ImportFrom(self, node):
        if node.level or not node.module or node.module.split(".")[0] not in ALLOWED_MODULES:
            raise ValueError("Import blocked: " + str(node.module))
        self.generic_visit(node)

    def visit_Attribute(self, node):
        if node.attr.startswith("_"):
            raise ValueError("Private/dunder attributes are blocked")
        self.generic_visit(node)

    def visit_Name(self, node):
        if node.id in BLOCKED_NAMES or node.id.startswith("__"):
            raise ValueError("Blocked name: " + node.id)
        self.generic_visit(node)

    def visit_Call(self, node):
        if isinstance(node.func, ast.Name) and node.func.id in BLOCKED_NAMES:
            raise ValueError("Blocked function: " + node.func.id)
        self.generic_visit(node)

def safe_import(name, globals=None, locals=None, fromlist=(), level=0):
    if level or name.split(".")[0] not in ALLOWED_MODULES:
        raise ImportError("This module is not available in the restricted runner.")
    return importlib.import_module(name)

SAFE_BUILTINS = {
    "abs": abs, "all": all, "any": any, "bool": bool, "dict": dict,
    "enumerate": enumerate, "filter": filter, "float": float, "int": int,
    "isinstance": isinstance, "len": len, "list": list, "map": map,
    "max": max, "min": min, "print": print, "range": range, "repr": repr,
    "reversed": reversed, "round": round, "set": set, "slice": slice,
    "sorted": sorted, "str": str, "sum": sum, "tuple": tuple, "zip": zip,
    "Exception": Exception, "ValueError": ValueError, "TypeError": TypeError,
    "ZeroDivisionError": ZeroDivisionError, "__import__": safe_import,
}

def main():
    if len(sys.argv) != 2:
        print("Usage: restricted-runner.py <script.py>")
        return 2
    filename = sys.argv[1]
    try:
        with open(filename, "r", encoding="utf-8") as source_file:
            source = source_file.read(65537)
        if len(source.encode("utf-8")) > 65536:
            raise ValueError("Python script exceeds the 64 KB execution limit.")
        tree = ast.parse(source, filename=filename, mode="exec")
        Guard().visit(tree)
        code = compile(tree, filename, "exec")
        scope = {"__builtins__": SAFE_BUILTINS, "__name__": "__main__"}
        exec(code, scope, scope)
        return 0
    except Exception as error:
        print(type(error).__name__ + ": " + str(error))
        return 1

if __name__ == "__main__":
    raise SystemExit(main())
