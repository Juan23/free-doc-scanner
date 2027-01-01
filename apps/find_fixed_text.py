"""Prints each fixed text that Kotlin code shows or reads aloud, through one of the calls or names of START.

A fixed text is a string with a letter outside its $name, ${expression} and %d parts, or with a fixed text as a value of one. Usage: find_fixed_text.py <folder>
"""
import re
import sys
from pathlib import Path

START = re.compile(
    r'\b(?P<call>Text|BasicText|AnnotatedString|Icon|Image|showSnackbar|createChooser)\('
    r'|\b(?:text|contentDescription|stateDescription|onClickLabel|onLongClickLabel|actionLabel|paneTitle)\s*=(?!=)')
NAME = re.compile(r'\$[A-Za-z_]\w*')
FORMAT = re.compile(r'%(?:\d+\\?\$)?[-+#0,]*\d*(?:\.\d+)?[sdfxeg]')
COMPARED_BEFORE = re.compile(r'(?:[=!]=|\bin)$')
COMPARED_AFTER = re.compile(r'\s*(?:[=!]=|!?in\b)')
BRANCH_CONDITION = re.compile(r'\s*(?:->|,)')
VALUE_BLOCK = re.compile(r'\b(?:when|let|run|ifEmpty|ifBlank|buildString)$')
VALUE_CALL = re.compile(r'\b(?:String\.format|append|appendLine)$')
CONTINUES = re.compile(r'\s*(?:\?:|\?\.|\.|else\b)')
UNFINISHED = re.compile(r'(?:\?:|[=+(]|->|\belse)\s*$')
SKIPPED_FOLDERS = {'build', '.build', 'test', 'androidTest'}


def end_of_block(code, at):
    """The position after the } that closes the { before `at`."""
    depth = 1
    while at < len(code) and depth:
        if code[at] == '"':
            at, _ = end_of_string(code, at)
            continue
        depth += {'{': 1, '}': -1}.get(code[at], 0)
        at += 1
    return at


def end_of_string(code, at):
    """The position after the string that starts at `at`, and whether it is a fixed text."""
    quote = '"""' if code.startswith('"""', at) else '"'
    at += len(quote)
    words = False
    while at < len(code) and not code.startswith(quote, at):
        if code[at] == '\\' and quote == '"':
            at += 2
        elif code.startswith('${', at):
            words = words or any(True for _ in fixed_texts(code, at + 2))
            at = end_of_block(code, at + 2)
        elif part := NAME.match(code, at) or FORMAT.match(code, at):
            at = part.end()
        else:
            words = words or code[at].isalpha()
            at += 1
    return at + len(quote), words


def end_of_comment(code, at):
    """The position after the comment at `at`, or `at` when none starts there."""
    if code.startswith('//', at):
        return (code + '\n').find('\n', at)
    if code.startswith('/*', at):
        end = code.find('*/', at + 2)
        return len(code) if end < 0 else end + 2
    return at


def without_comments(code):
    """The code with a space in place of each character of a comment, so every position stays the same."""
    kept = []
    at = 0
    while at < len(code):
        end = end_of_comment(code, at)
        if end > at:
            kept.append(re.sub(r'[^\n]', ' ', code[at:end]))
        elif code[at] == '"':
            end, _ = end_of_string(code, at)
            kept.append(code[at:end])
        elif code[at] == "'" and (letter := re.compile(r"'(?:\\.[^']*|[^'\\])'").match(code, at)):
            end = letter.end()
            kept.append(' ' * (end - at))
        else:
            end = at + 1
            kept.append(code[at])
        at = end
    return ''.join(kept)


def without_strings(code):
    """The code with a space in place of each character of a string."""
    kept = []
    at = 0
    while at < len(code):
        end = end_of_string(code, at)[0] if code[at] == '"' else at + 1
        kept.append(re.sub(r'[^\n]', ' ', code[at:end]) if code[at] == '"' else code[at])
        at = end
    return ''.join(kept)


def role_of_bracket(before, bracket, after_condition):
    """What the bracket after the code `before` holds: a value of the expression, a block that gives one, a condition or a call's arguments."""
    if before.endswith('->') or re.search(r'\belse$', before):
        return 'block' if bracket == '{' else 'value'
    if bracket == '{':
        return 'block' if after_condition or VALUE_BLOCK.search(before) else 'arguments'
    if re.search(r'\b(?:if|when)$', before):
        return 'condition'
    if bracket == '(' and VALUE_CALL.search(before):
        return 'value'
    return 'arguments' if bracket == '[' or re.search(r'[\w>)\]]$', before) else 'value'


def fixed_texts(code, start, in_call=False):
    """The positions of the fixed texts among the values that the expression at `start`, or each argument of a call, can have."""
    brackets = []
    after_condition = False
    at = start
    while at < len(code):
        character = code[at]
        before = code[start:at].rstrip()
        if character == '"':
            end, words = end_of_string(code, at)
            is_condition = (COMPARED_BEFORE.search(before) or COMPARED_AFTER.match(code, end)
                            or brackets and brackets[-1] == 'block' and BRANCH_CONDITION.match(code, end))
            if words and not is_condition and all(role in ('value', 'block') for role in brackets):
                yield at
            after_condition = False
            at = end
            continue
        if character in '([{':
            brackets.append(role_of_bracket(before, character, after_condition))
            after_condition = False
        elif character in ')]}':
            if not brackets:
                return
            after_condition = brackets.pop() == 'condition'
        elif in_call:
            after_condition = after_condition and character.isspace()
        elif not brackets and character in ',;':
            return
        elif not brackets and character == '\n':
            if before and not after_condition and not UNFINISHED.search(before) and not CONTINUES.match(code, at):
                return
        elif not character.isspace():
            after_condition = False
        at += 1


def main(folder):
    for path in sorted(Path(folder).rglob('*.kt')):
        if SKIPPED_FOLDERS & set(path.parts):
            continue
        source = path.read_text(encoding='utf-8')
        code = without_comments(source)
        lines = source.split('\n')
        numbers = {code.count('\n', 0, at) for start in START.finditer(without_strings(code)) for at in fixed_texts(code, start.end(), bool(start['call']))}
        for number in sorted(numbers):
            if not re.search(r'design-ok: .+', lines[number]):
                print(f'{path}:{number + 1}:{lines[number].strip()}')


if __name__ == '__main__':
    main(sys.argv[1])
