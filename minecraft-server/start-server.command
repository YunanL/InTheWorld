#!/bin/zsh
cd "${0:A:h}" || exit 1
java -Xms1G -Xmx4G -jar paper.jar --nogui
read -k 1 '?Press any key to close...'
print
