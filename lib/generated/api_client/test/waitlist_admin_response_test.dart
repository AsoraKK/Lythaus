import 'package:test/test.dart';
import 'package:lythaus_api_client/lythaus_api_client.dart';

// tests for WaitlistAdminResponse
void main() {
  final instance = WaitlistAdminResponseBuilder();
  // TODO add properties to the builder and call build()

  group(WaitlistAdminResponse, () {
    // BuiltList<WaitlistAdminItem> items
    test('to test the property `items`', () async {
      // TODO
    });

    // Whether the invitation schema and send flow are enabled for this admin environment.
    // bool inviteFeatureEnabled
    test('to test the property `inviteFeatureEnabled`', () async {
      // TODO
    });

    // Whether authorized administrators can record a manual waitlist status without sending an invitation.
    // bool manualStatusEnabled
    test('to test the property `manualStatusEnabled`', () async {
      // TODO
    });

    // String nextCursor
    test('to test the property `nextCursor`', () async {
      // TODO
    });

    // WaitlistAdminResponseSummary summary
    test('to test the property `summary`', () async {
      // TODO
    });

  });
}
