# Records docs/demo/demo.gif with https://github.com/charmbracelet/vhs
# Setup: copy plugins/mavenhandle/skills/app-store-precheck/test/fixtures/capacitor-bad
# to /tmp/my-app, then run `vhs docs/demo/demo.tape` from the repo root.
Output docs/demo/demo.gif

Set Shell "bash"
Set FontSize 16
Set Width 1200
Set Height 760
Set Padding 24
Set TypingSpeed 45ms
Set Theme "Catppuccin Mocha"

Hide
Type "cd /tmp/my-app && export PS1='$ ' LESS='-R' && clear"
Enter
Show

Sleep 600ms
Type "ls"
Enter
Sleep 1.2s
Type "FORCE_COLOR=1 npx -y @mavenhandle/app-store-precheck@1.8.2 . | less -R"
Sleep 500ms
Enter
Sleep 7s
Space
Sleep 5s
Type "G"
Sleep 8s
