#!/bin/sh
# Stands in for `piper` in the tests of media/piper.rs: checks its arguments, then returns its
# input as the "audio". A voice whose name contains "fail" makes it log and exit with an error.
if [ "$1" != -m ] || [ "$3" != --espeak_data ] || [ "$5" != --output_raw ] || [ "$6" != -q ]; then
  echo "bad arguments: $*" >&2
  exit 2
fi
case "$2" in
  *fail.onnx)
    printf 'line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nboom\n' >&2
    exit 1
    ;;
esac
exec cat
