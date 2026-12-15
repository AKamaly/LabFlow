# Packs

A pack is a folder of extra nodes. Everything that ships with LabFlow belongs to the core pack, and new nodes are added the same way, as packs.

## Using a pack

- Packs live in `~/Library/Application Support/LabFlow/packs/<id>/` for you, or in `<project>/packs/<id>/` for one project. A project pack wins when two packs use the same node kind.
- Nodes from a pack show up in Quick Add, the Node Palette and Context Help with the pack name. Their kinds are written `<pack id>/<name>`.
- Tools > Packs lists installed packs and the permissions each asks for, such as files, network, instruments or native code.

## Trust

A pack runs code on your Mac. Install a pack only from someone you trust. The install card says this before it copies anything, and you can remove a pack at any time by uninstalling it, which deletes its folder.

## Writing a pack

A pack has a manifest, with an id, a name, a version and the engine API it targets, plus an entry module that lists its nodes. Each node declares its kind, title, ports with types, a config schema, what it touches (nothing, files, instruments or the screen) and a short doc in plain words. That doc is what Context Help shows, so write it for the person wiring the node.

The generated node reference lists every node a pack adds as soon as it loads.
