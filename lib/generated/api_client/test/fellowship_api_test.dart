import 'package:test/test.dart';
import 'package:lythaus_api_client/lythaus_api_client.dart';


/// tests for FellowshipApi
void main() {
  final instance = LythausApiClient().getFellowshipApi();

  group(FellowshipApi, () {
    // Request one fresh specialist panel with the original portfolio
    //
    //Future<FellowshipApplicationReceipt> appealFellowshipDecision(String id, String idempotencyKey, AppealFellowshipDecisionRequest appealFellowshipDecisionRequest) async
    test('test appealFellowshipDecision', () async {
      // TODO
    });

    // Submit professional samples for independent review
    //
    //Future<FellowshipApplicationReceipt> applyForFellowship(String idempotencyKey, ApplyForFellowshipRequest applyForFellowshipRequest) async
    test('test applyForFellowship', () async {
      // TODO
    });

    // Submit a corrected revision against the current released version
    //
    //Future<FellowshipReportReceipt> correctFellowshipReport(String id, String idempotencyKey, CorrectFellowshipReportRequest correctFellowshipReportRequest) async
    test('test correctFellowshipReport', () async {
      // TODO
    });

    // Latest eligible public revision with byline and citation
    //
    //Future<ReadFellowshipReport200Response> readFellowshipReport(String id) async
    test('test readFellowshipReport', () async {
      // TODO
    });

    // Read own professional status, application, specialist assignments and latest reports
    //
    //Future<ReadMyFellowship200Response> readMyFellowship() async
    test('test readMyFellowship', () async {
      // TODO
    });

    // Read own latest submission for private review or correction
    //
    //Future readMyFellowshipReport(String id) async
    test('test readMyFellowshipReport', () async {
      // TODO
    });

    // Record one assigned review or recuse
    //
    //Future reviewFellowshipApplication(String id, String idempotencyKey, ReviewFellowshipApplicationRequest reviewFellowshipApplicationRequest) async
    test('test reviewFellowshipApplication', () async {
      // TODO
    });

    // Submit a private original article for checks
    //
    //Future<FellowshipReportReceipt> submitFellowshipReport(String idempotencyKey, FellowshipArticle fellowshipArticle) async
    test('test submitFellowshipReport', () async {
      // TODO
    });

  });
}
