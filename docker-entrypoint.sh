#!/bin/sh
# Entry point of the image. As root it gives /data to the user node, then becomes node;
# it never starts the server or the CLI as root. Called as `cairn` (a link to this file) it runs
# the admin CLI as node and leaves ownership alone: inside a running container the server process
# could move a link into the path between the listing and the change of owner.
set -eu

fix_owner=yes
case "$(basename "$0")" in
cairn)
	fix_owner=no
	set -- node /app/server/dist/cli/index.js "$@"
	;;
esac

if [ "$(id -u)" = "0" ]; then
	if [ "$fix_owner" = yes ]; then
		find /data ! -user node -exec chown -h node:node {} +
	fi
	HOME=~node
	export HOME
	exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
