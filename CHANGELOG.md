# Changelog

Notable changes to GiftApp are recorded here for each release.

## 0.6.1 (Unreleased)

### Fixed

- Group reserved and purchased gifts once per recipient and omit bought gifts from reservations.
- Use the gear emoji for the settings button.

## 0.6.0 (Unreleased)

### Changed

- Reworked the settings entry as an icon button and made admin user controls searchable and collapsible.
- Added a recipient-grouped summary of reserved and purchased gifts.

## 0.5.0 (Unreleased)

### Added

- Gift ideas can be shared with selected family members or external profiles, with a shared inbox and recipient labels in profile views.
- Create ideas for family members from the Ideas view in two steps, including sharing controls.
- Shared ideas support reservations and purchases by their author and selected profiles; idea purchases appear alongside wish purchases in one history.
- Admin CLI actions can list and clean orphaned idea purchases, including a blind cleanup path that never returns gifts addressed to the current admin.

### Fixed

- Gift recipients cannot access their own surprise ideas, including through shared views or admin cleanup endpoints.
- Removing a share revokes access and releases pending reservations; active purchases prevent share removal.

## 0.4.0

### Added

- Wishlist exports in CSV and YAML formats, limited to gifts visible to their owner.
- Admin-controlled managed profiles that can edit their own wishlists without viewing other family wishlists.
- A managed profile flag with a backward-compatible SQLite migration; existing profiles remain unmanaged.
- Explicit owner privacy guidance and regression coverage for reservation and purchase data.

### Fixed

- Keep reservation and purchase details, including deleted wishes, out of owner wishlist exports.
- Include shared server modules in the runtime image so the server can resolve the label-color module at startup.

## 0.3.1

### Added

- Wishes can have multiple labels. Existing labels are suggested as you type, new labels can be created inline, and each label has a consistent color.
- Profile avatars now offer 16 emoji choices.
- SQLite schema revisions and ordered startup migrations. Existing databases are adopted and upgraded automatically before the server accepts requests.
- Human-readable, single-line logs by default, with `LOG_FORMAT=json` available for machine-readable output.
- Private gift ideas can be kept for other profiles, edited from profile or global views, and retained by recipient name if that profile is deleted.
- Reserved gifts can be marked as bought, shown as purchased to other viewers, and reverted from Settings. Bought gifts deleted by their owner remain visible in other viewers' lists until reverted.
- Wishlist gifts require a useful name, entered manually or resolved from their product URL.

### Changed

- Labels are stored in lowercase, and existing categories are migrated into labels.
- Manual price entry defaults to euros and no longer requires a currency field. Currency detected from product links is preserved.
- Log verbosity is configurable with `LOG_LEVEL`; credentials and request query strings are omitted from request logs.
