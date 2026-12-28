package web

import (
	"strings"
	"testing"
)

func TestAssetNamesUsePrefixAndIncludeTemplates(t *testing.T) {
	names := AssetNames()
	want := map[string]bool{}
	for _, n := range []string{
		"index.html", "index.txt", "robots.txt", "download.html",
		"download.image.html", "download.video.html", "download.audio.html",
		"download.markdown.html", "download.sandbox.html",
	} {
		want[Prefix+"/"+n] = false
	}
	for _, n := range names {
		if _, ok := want[n]; ok {
			want[n] = true
		}
	}
	for n, found := range want {
		if !found {
			t.Errorf("AssetNames is missing %s", n)
		}
	}
}

func TestAssetAcceptsPrefixedAndPlainNames(t *testing.T) {
	a, err := Asset("dist/index.html")
	if err != nil {
		t.Fatal(err)
	}
	b, err := Asset("index.html")
	if err != nil {
		t.Fatal(err)
	}
	if string(a) != string(b) || !strings.Contains(string(a), "{{.Hostname}}") {
		t.Error("index.html content differs or lost its template fields")
	}
}

func TestAssetDirListsRoot(t *testing.T) {
	for _, name := range []string{"", "dist", "dist/"} {
		names, err := AssetDir(name)
		if err != nil || len(names) == 0 {
			t.Fatalf("AssetDir(%q) = %v, %v", name, names, err)
		}
	}
	if _, err := AssetDir("dist/scripts"); err != nil {
		t.Error(err)
	}
	if _, err := AssetDir("dist/nope"); err == nil {
		t.Error("expected error for a missing directory")
	}
}
