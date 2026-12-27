# Everything that went wrong with the container

## It worked on my machine

The detector ran locally but exited with code 137 on the server. The kernel had killed it: the container was limited to 512 MB and the recordings need about 900 MB. Raising the memory limit fixed it.

## Port already in use

`docker compose up` failed because an old copy was still running. `docker compose down --remove-orphans` cleared it.

## Files owned by root

Results written to the mounted folder could not be deleted by anyone else. Running the process as an ordinary user inside the image solved it.

## Slow builds

Every change reinstalled all packages. Copying the requirements file before the source code let Docker reuse the cached layer, and builds dropped from six minutes to twenty seconds.
