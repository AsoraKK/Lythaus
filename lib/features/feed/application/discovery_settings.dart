// ignore_for_file: public_member_api_docs
import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/features/auth/application/auth_providers.dart';
import 'package:lythaus/features/feed/application/feed_read_session.dart';
import 'package:lythaus/state/models/feed_models.dart';

const discoverySyncEnabled = bool.fromEnvironment('LYTHAUS_DISCOVERY_SYNC');
const companyAccountsEnabled =
    discoverySyncEnabled && bool.fromEnvironment('LYTHAUS_COMPANY_ACCOUNTS');
const developingStoriesEnabled = bool.fromEnvironment('LYTHAUS_DEVELOPING');

enum DiscoveryMode { balanced, strict, newest }

final _whitespace = RegExp(r'\s+');

String normalTerm(String s) =>
    s.trim().toLowerCase().replaceAll(_whitespace, ' ');

String _withoutAt(String s) => s.startsWith('@') ? s.substring(1) : s;

class DiscoverySettings {
  const DiscoverySettings({
    this.mode = DiscoveryMode.balanced,
    this.interests = const [],
    this.favourites = const [],
    this.excluded = const [],
    this.hiddenAuthors = const [],
    this.regions = const [],
    this.languages = const [],
    this.formats = const [],
    this.promotions = false,
  });
  final DiscoveryMode mode;
  final List<String> interests,
      favourites,
      excluded,
      hiddenAuthors,
      regions,
      languages,
      formats;
  final bool promotions;
  bool get filtered =>
      mode == DiscoveryMode.strict ||
      languages.isNotEmpty ||
      regions.isNotEmpty ||
      formats.isNotEmpty ||
      excluded.isNotEmpty ||
      hiddenAuthors.isNotEmpty;
  Map<String, dynamic> toJson() => {
    'mode': mode.name,
    'interests': interests,
    'favourites': favourites,
    'excluded': excluded,
    'hiddenAuthors': hiddenAuthors,
    'regions': regions,
    'languages': languages,
    'formats': formats,
    'promotions': promotions,
  };

  factory DiscoverySettings.fromJson(Map<String, dynamic> json) {
    List<String> terms(String key) => ((json[key] as List?) ?? const [])
        .whereType<String>()
        .map(normalTerm)
        .where((e) => e.isNotEmpty)
        .toSet()
        .toList();
    return DiscoverySettings(
      mode: DiscoveryMode.values.byName(json['mode'] as String? ?? 'balanced'),
      interests: terms('interests'),
      favourites: terms('favourites'),
      excluded: terms('excluded'),
      hiddenAuthors: terms('hiddenAuthors'),
      regions: terms('regions'),
      languages: terms('languages'),
      formats: terms('formats'),
      promotions: json['promotions'] == true,
    );
  }

  DiscoverySettings withField(String key, Object value) =>
      DiscoverySettings.fromJson({...toJson(), key: value});

  String _text(FeedItem item) => normalTerm(
    [
      item.title,
      item.body,
      ...item.tags,
      item.discovery?.topic ?? '',
    ].join(' '),
  );

  String? match(FeedItem item) {
    if (favourites.isEmpty && interests.isEmpty) return null;
    return _matchText(_text(item));
  }

  String? _matchText(String text) {
    for (final t in favourites) {
      if (text.contains(t)) return t;
    }
    for (final t in interests) {
      if (text.contains(t)) return t;
    }
    return null;
  }

  bool _allowsMetadata(FeedItem item, Set<String> hidden) {
    final data = item.discovery;
    if (hidden.isNotEmpty &&
        (hidden.contains(item.authorId) ||
            hidden.contains(data?.handle?.toLowerCase()) ||
            hidden.contains(_withoutAt(normalTerm(item.author))))) {
      return false;
    }
    if (formats.isNotEmpty &&
        !formats.contains(data?.format ?? item.contentType.name)) {
      return false;
    }
    if (languages.isNotEmpty &&
        !languages.contains(data?.language?.toLowerCase())) {
      return false;
    }
    if (regions.isNotEmpty && !regions.contains(data?.region?.toLowerCase())) {
      return false;
    }
    return true;
  }

  // Stable partitions keep the relative order of works selected by the server.
  List<FeedItem> select(List<FeedItem> posts, {bool preview = false}) {
    if (!filtered &&
        mode == DiscoveryMode.balanced &&
        (interests.isEmpty ||
            (!preview &&
                posts.any((item) => item.discovery?.receipt != null)))) {
      return List.of(posts);
    }
    if (mode == DiscoveryMode.strict &&
        interests.isEmpty &&
        favourites.isEmpty) {
      return [];
    }
    final hidden = hiddenAuthors.map(_withoutAt).toSet();
    final eligible = <FeedItem>[];
    final preferred = <FeedItem>[];
    final related = <FeedItem>[];
    final other = <FeedItem>[];
    var prioritise = mode != DiscoveryMode.newest && interests.isNotEmpty;
    for (final item in posts) {
      if (!_allowsMetadata(item, hidden)) continue;
      late final text = _text(item);
      if (excluded.isNotEmpty && excluded.any(text.contains)) continue;
      late final term = _matchText(text);
      if (mode == DiscoveryMode.strict && term == null) continue;
      eligible.add(item);
      if (!preview && item.discovery?.receipt != null) prioritise = false;
      if (!prioritise) continue;
      if (term == null) {
        other.add(item);
      } else if (favourites.contains(term)) {
        preferred.add(item);
      } else {
        related.add(item);
      }
    }
    if (mode == DiscoveryMode.newest) {
      eligible.sort((a, b) => b.publishedAt.compareTo(a.publishedAt));
    }
    return prioritise ? [...preferred, ...related, ...other] : eligible;
  }
}

class DiscoveryDeviceState {
  const DiscoveryDeviceState({
    this.settings = const DiscoverySettings(),
    this.remember = true,
    this.counts = const {},
    this.revision = 0,
  });
  final DiscoverySettings settings;
  final bool remember;
  final Map<String, int> counts;
  final int revision;
  List<String> get suggestions =>
      counts.keys.toList()..sort((a, b) => counts[b]!.compareTo(counts[a]!));
  DiscoveryDeviceState update({
    DiscoverySettings? settings,
    bool? remember,
    Map<String, int>? counts,
    int? revision,
  }) => DiscoveryDeviceState(
    settings: settings ?? this.settings,
    remember: remember ?? this.remember,
    counts: (remember ?? this.remember) ? counts ?? this.counts : const {},
    revision: revision ?? this.revision,
  );
  DiscoveryDeviceState record(String raw) {
    final term = normalTerm(raw).replaceFirst(RegExp('^#'), '');
    if (!remember ||
        term.isEmpty ||
        term.length > 80 ||
        !RegExp(r'^[\p{L}\p{N}_ ]+$', unicode: true).hasMatch(term)) {
      return this;
    }
    final next = <String, int>{
      term: (counts[term] ?? 0) + 1,
      ...(Map.of(counts)..remove(term)),
    };
    if (next.length > 40) next.remove(next.keys.last);
    return update(counts: next);
  }
}

class DiscoveryStore {
  const DiscoveryStore();
  static const _storage = FlutterSecureStorage(
    webOptions: WebOptions(
      dbName: 'LythausDiscovery',
      publicKey: 'LythausDiscovery',
    ),
  );
  Future<DiscoveryDeviceState> read(String account) async {
    final raw = await _storage.read(key: 'discovery.v1.$account');
    if (raw == null) return const DiscoveryDeviceState();
    final data = jsonDecode(raw) as Map<String, dynamic>;
    return DiscoveryDeviceState(
      settings: DiscoverySettings.fromJson(
        data['settings'] as Map<String, dynamic>,
      ),
      remember: data['remember'] == true,
      counts: Map<String, int>.from(data['counts'] as Map),
      revision: data['revision'] as int? ?? 0,
    );
  }

  Future<void> write(String account, DiscoveryDeviceState value) =>
      _storage.write(
        key: 'discovery.v1.$account',
        value: jsonEncode({
          'settings': value.settings.toJson(),
          'remember': value.remember,
          'counts': value.counts,
          'revision': value.revision,
        }),
      );
}

final discoveryStoreProvider = Provider((_) => const DiscoveryStore());
final discoverySettingsProvider =
    StateNotifierProvider<
      DiscoveryController,
      AsyncValue<DiscoveryDeviceState>
    >((ref) {
      final session = ref.watch(feedReadSessionProvider);
      final account = ref.watch(currentUserProvider)?.id;
      return DiscoveryController(
        ref,
        session,
        session.isAuthenticated ? account : null,
        ref.watch(discoveryStoreProvider),
      );
    });

class DiscoveryController
    extends StateNotifier<AsyncValue<DiscoveryDeviceState>> {
  DiscoveryController(this._ref, this._session, this._account, this._store)
    : super(const AsyncLoading()) {
    _ready = _load();
  }
  final Ref _ref;
  final FeedReadSession _session;
  final String? _account;
  final DiscoveryStore _store;
  late Future<void> _ready;
  bool _temporary = false;
  bool get temporary => _temporary;
  bool get sync => discoverySyncEnabled && _account != null;

  Future<DiscoveryDeviceState> _sync(
    DiscoveryDeviceState local, {
    required bool save,
  }) async {
    final token = await _session.readToken();
    _session.requireCurrent();
    final response = await _ref
        .read(secureDioProvider)
        .request<Map<String, dynamic>>(
          '/api/feed/discovery-settings',
          data: save
              ? {
                  'settings': local.settings.toJson(),
                  'revision': local.revision,
                }
              : null,
          options: Options(
            method: save ? 'PUT' : 'GET',
            headers: {'Authorization': 'Bearer $token'},
          ),
        );
    _session.requireCurrent();
    final payload = response.data!['data'] ?? response.data!;
    return local.update(
      settings: DiscoverySettings.fromJson(
        payload['settings'] as Map<String, dynamic>,
      ),
      revision: payload['revision'] as int,
    );
  }

  Future<void> _load() async {
    var local = const DiscoveryDeviceState();
    if (_account != null) {
      try {
        local = await _store.read(_account).timeout(const Duration(seconds: 3));
      } catch (_) {
        _temporary = true;
      }
    }
    if (!mounted || !_session.isCurrent) return;
    if (sync) {
      try {
        local = await _sync(local, save: false);
      } catch (e, st) {
        if (mounted && _session.isCurrent) state = AsyncError(e, st);
        return;
      }
    }
    if (mounted && _session.isCurrent) state = AsyncData(local);
  }

  Future<void> _change(
    DiscoveryDeviceState Function(DiscoveryDeviceState) edit, {
    bool save = false,
  }) {
    final result = _ready.then((_) async {
      _session.requireCurrent();
      if (!mounted) throw StateError('Session changed');
      final previous = state.requireValue;
      var next = edit(previous);
      if (identical(previous, next)) return;
      if (save && sync) next = await _sync(next, save: true);
      _session.requireCurrent();
      if (_account != null) {
        try {
          await _store.write(_account, next);
          _temporary = false;
        } catch (_) {
          _temporary = true;
          if (!save || !sync) rethrow;
        }
      }
      if (mounted && _session.isCurrent) state = AsyncData(next);
    });
    _ready = result.catchError((Object _) {});
    return result;
  }

  Future<void> save(DiscoverySettings settings) =>
      _change((s) => s.update(settings: settings), save: true);
  Future<void> remember(bool value) =>
      _change((s) => s.update(remember: value));
  Future<void> dismiss([String? term]) => _change(
    (s) =>
        s.update(counts: term == null ? {} : (Map.of(s.counts)..remove(term))),
  );
  Future<void> record(String term) async {
    if (_account == null) return;
    try {
      await _change((s) => s.record(term));
    } catch (_) {
      /* Search works without storage. */
    }
  }
}
