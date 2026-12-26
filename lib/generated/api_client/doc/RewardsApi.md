# lythaus_api_client.api.RewardsApi

## Load the API package
```dart
import 'package:lythaus_api_client/api.dart';
```

All URIs are relative to *https://api.lythaus.co/api*

Method | HTTP request | Description
------------- | ------------- | -------------
[**chooseMemberBenefit**](RewardsApi.md#choosememberbenefit) | **POST** /rewards/me/benefits | Select a versioned offer without linking or redeeming it
[**getMyMonthlyRewards**](RewardsApi.md#getmymonthlyrewards) | **GET** /rewards/me/monthly | Read my monthly level and reward eligibility
[**listMemberBenefits**](RewardsApi.md#listmemberbenefits) | **GET** /rewards/me/benefits | Approved partner benefits with terms, affiliate disclosures and selection state
[**listPartnerLinks**](RewardsApi.md#listpartnerlinks) | **GET** /rewards/me/partner-links | List own connections and verified redemptions while keeping consent revocation independent of eligibility
[**readRewardsYear**](RewardsApi.md#readrewardsyear) | **GET** /rewards/me/year | Own confirmed monthly levels and verified savings by currency
[**rewardsMeGet**](RewardsApi.md#rewardsmeget) | **GET** /rewards/me | Get my rewards snapshot
[**rewardsRedeemPost**](RewardsApi.md#rewardsredeempost) | **POST** /rewards/{id}/redeem | Redeem a reward
[**updatePartnerLink**](RewardsApi.md#updatepartnerlink) | **POST** /rewards/me/partner-links | Link with explicit consent, withdraw consent or request a short-lived single-use code


# **chooseMemberBenefit**
> chooseMemberBenefit(idempotencyKey, chooseMemberBenefitRequest)

Select a versioned offer without linking or redeeming it

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getRewardsApi();
final String idempotencyKey = idempotencyKey_example; // String | Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed.
final ChooseMemberBenefitRequest chooseMemberBenefitRequest = ; // ChooseMemberBenefitRequest |

try {
    api.chooseMemberBenefit(idempotencyKey, chooseMemberBenefitRequest);
} catch on DioException (e) {
    print('Exception when calling RewardsApi->chooseMemberBenefit: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **idempotencyKey** | **String**| Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. |
 **chooseMemberBenefitRequest** | [**ChooseMemberBenefitRequest**](ChooseMemberBenefitRequest.md)|  |

### Return type

void (empty response body)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **getMyMonthlyRewards**
> MonthlyRewardsMeResponse getMyMonthlyRewards()

Read my monthly level and reward eligibility

Returns the server-owned fixed monthly level snapshot and the member's current reward selection state. Paid tier changes reward choices only, not reputation scoring. No snapshot, selection or partner state is exposed until its owner-approved configuration is available.

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getRewardsApi();

try {
    final response = api.getMyMonthlyRewards();
    print(response);
} catch on DioException (e) {
    print('Exception when calling RewardsApi->getMyMonthlyRewards: $e\n');
}
```

### Parameters
This endpoint does not need any parameter.

### Return type

[**MonthlyRewardsMeResponse**](MonthlyRewardsMeResponse.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **listMemberBenefits**
> listMemberBenefits()

Approved partner benefits with terms, affiliate disclosures and selection state

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getRewardsApi();

try {
    api.listMemberBenefits();
} catch on DioException (e) {
    print('Exception when calling RewardsApi->listMemberBenefits: $e\n');
}
```

### Parameters
This endpoint does not need any parameter.

### Return type

void (empty response body)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: Not defined

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **listPartnerLinks**
> ListPartnerLinks200Response listPartnerLinks()

List own connections and verified redemptions while keeping consent revocation independent of eligibility

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getRewardsApi();

try {
    final response = api.listPartnerLinks();
    print(response);
} catch on DioException (e) {
    print('Exception when calling RewardsApi->listPartnerLinks: $e\n');
}
```

### Parameters
This endpoint does not need any parameter.

### Return type

[**ListPartnerLinks200Response**](ListPartnerLinks200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **readRewardsYear**
> ReadRewardsYear200Response readRewardsYear(year)

Own confirmed monthly levels and verified savings by currency

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getRewardsApi();
final int year = 56; // int |

try {
    final response = api.readRewardsYear(year);
    print(response);
} catch on DioException (e) {
    print('Exception when calling RewardsApi->readRewardsYear: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **year** | **int**|  |

### Return type

[**ReadRewardsYear200Response**](ReadRewardsYear200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **rewardsMeGet**
> RewardsMeResponse rewardsMeGet()

Get my rewards snapshot

Returns rewards available under the caller's subscription tier, reputation level, redemption limits, and fraud/maturity checks.

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getRewardsApi();

try {
    final response = api.rewardsMeGet();
    print(response);
} catch on DioException (e) {
    print('Exception when calling RewardsApi->rewardsMeGet: $e\n');
}
```

### Parameters
This endpoint does not need any parameter.

### Return type

[**RewardsMeResponse**](RewardsMeResponse.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **rewardsRedeemPost**
> RewardRedemption rewardsRedeemPost(id, idempotencyKey)

Redeem a reward

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getRewardsApi();
final String id = id_example; // String |
final String idempotencyKey = idempotencyKey_example; // String | Optional caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. If omitted, the mutation executes without replay protection.

try {
    final response = api.rewardsRedeemPost(id, idempotencyKey);
    print(response);
} catch on DioException (e) {
    print('Exception when calling RewardsApi->rewardsRedeemPost: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **id** | **String**|  |
 **idempotencyKey** | **String**| Optional caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. If omitted, the mutation executes without replay protection. | [optional]

### Return type

[**RewardRedemption**](RewardRedemption.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **updatePartnerLink**
> updatePartnerLink(idempotencyKey, updatePartnerLinkRequest)

Link with explicit consent, withdraw consent or request a short-lived single-use code

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getRewardsApi();
final String idempotencyKey = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String |
final UpdatePartnerLinkRequest updatePartnerLinkRequest = ; // UpdatePartnerLinkRequest |

try {
    api.updatePartnerLink(idempotencyKey, updatePartnerLinkRequest);
} catch on DioException (e) {
    print('Exception when calling RewardsApi->updatePartnerLink: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **idempotencyKey** | **String**|  |
 **updatePartnerLinkRequest** | [**UpdatePartnerLinkRequest**](UpdatePartnerLinkRequest.md)|  |

### Return type

void (empty response body)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)
