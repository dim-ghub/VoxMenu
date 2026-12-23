PLUGIN_ID := vox-menu
PLUGIN_DIR := $(or $(XDG_CONFIG_HOME),$(HOME)/.config)/mocktail/plugins/$(PLUGIN_ID)
PLUGIN_FILES := plugin.json main.js synth.js servers.js clicker.js piano.js

.PHONY: install uninstall zip test

install:
	@mkdir -p "$(PLUGIN_DIR)"
	install -m644 $(PLUGIN_FILES) "$(PLUGIN_DIR)/"
	@echo "Installed $(PLUGIN_ID) to $(PLUGIN_DIR)"
	@echo "Enable and approve its permissions in Nightcap Settings -> Plugins."

uninstall:
	rm -rf "$(PLUGIN_DIR)"
	@echo "Removed $(PLUGIN_DIR)"

zip:
	rm -f $(PLUGIN_ID).zip
	zip -q $(PLUGIN_ID).zip $(PLUGIN_FILES)
	@echo "Created $(PLUGIN_ID).zip"

test:
	node tests/test.mjs
