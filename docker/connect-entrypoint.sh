#!/bin/sh
set -e

# The base path without a slash at its end: "/" would make "//assets/", which matches nothing
export PH_CONNECT_BASE_PREFIX="${PH_CONNECT_BASE_PATH%/}"

# Substitute environment variables in nginx configuration
envsubst '${PORT},${PH_CONNECT_BASE_PATH},${PH_CONNECT_BASE_PREFIX}' < /etc/nginx/nginx.conf.template > /etc/nginx/nginx.conf

echo "Testing nginx configuration..."
nginx -t

if [ $? -eq 0 ]; then
    echo "Connect available at: http://localhost:${PORT}${PH_CONNECT_BASE_PATH}"
    exec nginx -g "daemon off;"
else
    echo "Nginx configuration test failed"
    exit 1
fi
