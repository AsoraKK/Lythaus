import 'package:test/test.dart';
import 'package:lythaus_api_client/lythaus_api_client.dart';


/// tests for FeedApi
void main() {
  final instance = LythausApiClient().getFeedApi();

  group(FeedApi, () {
    // List recent topics with multiple human bylines
    //
    //Future<DiscoveryFeedPage> feedDeveloping({ int limit }) async
    test('test feedDeveloping', () async {
      // TODO
    });

    // List the public discovery feed or search a tag
    //
    // Anonymous callers receive the public page. Authenticated callers additionally receive block and mute filtering. Supplying tag requests exact hashtag search in chronological order; tag search currently returns unavailable until a migration-backed exact-token index passes representative-scale validation.
    //
    //Future<DiscoveryFeedPage> feedDiscover({ String cursor, int limit, String q, String tag }) async
    test('test feedDiscover', () async {
      // TODO
    });

    // List posts by accounts the reader follows
    //
    //Future<DiscoveryFeedPage> feedFollowing({ int limit, String cursor }) async
    test('test feedFollowing', () async {
      // TODO
    });

    // List the authenticated personal feed
    //
    //Future<PersonalFeedPage> feedList({ String cursor, int limit }) async
    test('test feedList', () async {
      // TODO
    });

    // List the Black-tier News Board
    //
    // This is an authenticated Black-only entitlement. Free and Premium callers receive a forbidden response; there is no preview contract.
    //
    //Future<NewsBoardFeedPage> feedNews({ String cursor, int limit }) async
    test('test feedNews', () async {
      // TODO
    });

    // Read private Discovery settings
    //
    //Future<DiscoveryPreferences> getDiscoverySettings() async
    test('test getDiscoverySettings', () async {
      // TODO
    });

    // List the Black-tier News Board
    //
    // Compatibility alias for `/feed/news`. This is an authenticated Black-only entitlement.
    //
    //Future<NewsBoardFeedPage> newsBoardGetLegacy({ String cursor, int limit }) async
    test('test newsBoardGetLegacy', () async {
      // TODO
    });

    // Acknowledge a visible Discovery item
    //
    //Future recordDiscoveryImpression(RecordDiscoveryImpressionRequest recordDiscoveryImpressionRequest) async
    test('test recordDiscoveryImpression', () async {
      // TODO
    });

    // Save a revision of private Discovery settings
    //
    //Future<DiscoveryPreferences> updateDiscoverySettings(DiscoveryPreferences discoveryPreferences) async
    test('test updateDiscoverySettings', () async {
      // TODO
    });

  });
}
