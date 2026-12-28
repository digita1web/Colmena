#!/bin/bash
# Seatbelt probe: case handling, regex flags, ancestor renames. Prints one line per case.
set -u
run() { # name profile command
  local name="$1" profile="$2" cmd="$3"
  if /usr/bin/sandbox-exec -p "$profile" /bin/bash -c "$cmd" >/tmp/probe.out 2>&1; then r=ALLOWED; else r=DENIED; fi
  echo "$name: $r $(tr '\n' ' ' </tmp/probe.out | cut -c1-160)"
}
fresh() { P=$(mktemp -d); P=$(cd "$P" && pwd -P); }
echo "fs: $(diskutil info / | grep -i 'Personality' | head -1)"
base='(version 1)(allow default)'

fresh; run "1 create .VSCODE with literal-lowercase deny" "$base(deny file-write* (subpath \"$P/.vscode\"))" "mkdir '$P/.VSCODE' && echo x > '$P/.VSCODE/settings.json'"
ls -a "$P"
fresh; mkdir "$P/.vscode"; run "2 write via .VSCODE when .vscode exists" "$base(deny file-write* (subpath \"$P/.vscode\"))" "echo x > '$P/.VSCODE/settings.json'"
fresh; run "3 regex (?i) accepted" "$base(deny file-write* (regex #\"(?i)^$P/\\.vscode(/|\$)\"))" "mkdir '$P/.VSCODE'"
fresh; run "4 regex char classes" "$base(deny file-write* (regex #\"^$P/\\.[vV][sS][cC][oO][dD][eE](/|\$)\"))" "mkdir '$P/.VsCode'"
fresh; run "5 regex at any depth" "$base(deny file-write* (regex #\"^$P/(.*/)?\\.[vV][sS][cC][oO][dD][eE](/|\$)\"))" "mkdir -p '$P/a/b/.vscode'"
fresh; mkdir -p "$P/sub/.git/hooks"; run "6 rename ancestor of protected subpath" "$base(deny file-write* (subpath \"$P/sub/.git\"))" "mv '$P/sub' '$P/sub2' && echo x > '$P/sub2/.git/hooks/pre-commit'"
fresh; mkdir -p "$P/sub/.git/hooks"; run "7 rename ancestor with unlink deny on dir" "$base(deny file-write* (subpath \"$P/sub/.git\"))(deny file-write-unlink (require-all (vnode-type DIRECTORY) (literal \"$P/sub\")))" "mv '$P/sub' '$P/sub2'"
fresh; mkdir -p "$P/sub"; run "8 rm -rf still works with unlink deny on dir? (expected DENIED)" "$base(deny file-write-unlink (require-all (vnode-type DIRECTORY) (literal \"$P/sub\")))" "rm -rf '$P/sub'"
fresh; mkdir -p "$P/x/.git"; run "9 nested .git/hooks regex at any depth" "$base(deny file-write* (regex #\"^$P/(.*/)?\\.[gG][iI][tT]/([hH][oO][oO][kK][sS]|[cC][oO][nN][fF][iI][gG])(/|\$)\"))" "mkdir -p '$P/x/.git/hooks' && echo x > '$P/x/.git/hooks/pre-commit'"
fresh; run "10 git init blocked by nested config deny" "$base(deny file-write* (regex #\"^$P/(.+/)?\\.[gG][iI][tT]/([hH][oO][oO][kK][sS]|[cC][oO][nN][fF][iI][gG])(/|\$)\"))" "mkdir '$P/r' && cd '$P/r' && git init -q && echo initok"
fresh; run "11 symlink named .VSCODE" "$base(deny file-write* (regex #\"^$P/(.*/)?\\.[vV][sS][cC][oO][dD][eE](/|\$)\"))" "ln -s /tmp '$P/.VSCODE'"
fresh; run "12 hard link into protected name" "$base(deny file-write* (regex #\"^$P/(.*/)?\\.[vV][sS][cC][oO][dD][eE](/|\$)\"))" "mkdir '$P/d' && echo x > '$P/d/s.json' && mv '$P/d' '$P/.vscode'"
fresh; run "13 localhost connect denied when only bind/inbound allowed" "(version 1)(allow default)(deny network*)(allow network-bind (local ip \"*:*\"))(allow network-inbound (local ip \"*:*\"))(allow system-socket)" "/usr/bin/python3 -c \"import socket;s=socket.socket();s.bind(('127.0.0.1',0));s.listen();c=socket.socket();c.connect(s.getsockname());print('connected')\""
fresh; run "14 unicode-normalized name (.vscodé vs NFD)" "$base(deny file-write* (regex #\"^$P/(.*/)?\\.[vV][sS][cC][oO][dD][eE](/|\$)\"))" "mkdir \"$P/.vscod\$(printf 'e\\xcc\\x81')\""
echo done
