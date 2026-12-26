import 'package:test/test.dart';
import 'package:lythaus_api_client/lythaus_api_client.dart';


/// tests for RewardsApi
void main() {
  final instance = LythausApiClient().getRewardsApi();

  group(RewardsApi, () {
    // Select a versioned offer without linking or redeeming it
    //
    //Future chooseMemberBenefit(String idempotencyKey, ChooseMemberBenefitRequest chooseMemberBenefitRequest) async
    test('test chooseMemberBenefit', () async {
      // TODO
    });

    // Read my monthly level and reward eligibility
    //
    // Returns the server-owned fixed monthly level snapshot and the member's current reward selection state. Paid tier changes reward choices only, not reputation scoring. No snapshot, selection or partner state is exposed until its owner-approved configuration is available.
    //
    //Future<MonthlyRewardsMeResponse> getMyMonthlyRewards() async
    test('test getMyMonthlyRewards', () async {
      // TODO
    });

    // Approved partner benefits with terms, affiliate disclosures and selection state
    //
    //Future listMemberBenefits() async
    test('test listMemberBenefits', () async {
      // TODO
    });

    // List own connections and verified redemptions while keeping consent revocation independent of eligibility
    //
    //Future<ListPartnerLinks200Response> listPartnerLinks() async
    test('test listPartnerLinks', () async {
      // TODO
    });

    // Own confirmed monthly levels and verified savings by currency
    //
    //Future<ReadRewardsYear200Response> readRewardsYear(int year) async
    test('test readRewardsYear', () async {
      // TODO
    });

    // Get my rewards snapshot
    //
    // Returns rewards available under the caller's subscription tier, reputation level, redemption limits, and fraud/maturity checks.
    //
    //Future<RewardsMeResponse> rewardsMeGet() async
    test('test rewardsMeGet', () async {
      // TODO
    });

    // Redeem a reward
    //
    //Future<RewardRedemption> rewardsRedeemPost(String id, { String idempotencyKey }) async
    test('test rewardsRedeemPost', () async {
      // TODO
    });

    // Link with explicit consent, withdraw consent or request a short-lived single-use code
    //
    //Future updatePartnerLink(String idempotencyKey, UpdatePartnerLinkRequest updatePartnerLinkRequest) async
    test('test updatePartnerLink', () async {
      // TODO
    });

  });
}
