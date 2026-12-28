// Package web embeds the built theme (dist/) so that transfer.sh can serve it
// without --web-path.
//
// transfer.sh imports this package as github.com/dutchcoders/transfer.sh-web
// and uses the go-bindata API: Prefix, Asset, AssetDir, AssetNames. Asset and
// AssetDir receive names that include Prefix, because go-bindata-assetfs joins
// Prefix onto every request path before calling them.
package web

import (
	"embed"
	"io/fs"
	"sort"
	"strings"
)

//go:embed all:dist
var distFS embed.FS

// Prefix is the directory prefix of every embedded asset name.
var Prefix = "dist"

// FS returns the embedded filesystem rooted at the dist directory.
func FS() fs.FS {
	subFS, _ := fs.Sub(distFS, Prefix)
	return subFS
}

// full returns name as a path inside the embedded filesystem. Names may be
// given with or without Prefix.
func full(name string) string {
	name = strings.Trim(name, "/")
	if name == "" || name == "." {
		return Prefix
	}
	if name == Prefix || strings.HasPrefix(name, Prefix+"/") {
		return name
	}
	return Prefix + "/" + name
}

// Asset returns the content of an embedded file. The name is usually of the
// form "dist/index.html".
func Asset(name string) ([]byte, error) {
	return distFS.ReadFile(full(name))
}

// MustAsset returns the content of an embedded file or panics.
func MustAsset(name string) []byte {
	data, err := Asset(name)
	if err != nil {
		panic(err)
	}
	return data
}

// AssetDir returns the names of the entries directly inside a directory.
// An empty name lists the root of the embedded tree.
func AssetDir(name string) ([]string, error) {
	entries, err := distFS.ReadDir(full(name))
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		names = append(names, entry.Name())
	}
	return names, nil
}

// AssetNames returns the name of every embedded file, including Prefix.
func AssetNames() []string {
	var names []string
	_ = fs.WalkDir(distFS, Prefix, func(path string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			names = append(names, path)
		}
		return nil
	})
	sort.Strings(names)
	return names
}
