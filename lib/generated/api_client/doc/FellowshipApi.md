# lythaus_api_client.api.FellowshipApi

## Load the API package
```dart
import 'package:lythaus_api_client/api.dart';
```

All URIs are relative to *https://api.lythaus.co/api*

Method | HTTP request | Description
------------- | ------------- | -------------
[**appealFellowshipDecision**](FellowshipApi.md#appealfellowshipdecision) | **POST** /fellowship/applications/{id}/appeal | Request one fresh specialist panel with the original portfolio
[**applyForFellowship**](FellowshipApi.md#applyforfellowship) | **POST** /fellowship/applications | Submit professional samples for independent review
[**correctFellowshipReport**](FellowshipApi.md#correctfellowshipreport) | **POST** /fellowship/reports/{id}/corrections | Submit a corrected revision against the current released version
[**readFellowshipReport**](FellowshipApi.md#readfellowshipreport) | **GET** /fellowship/reports/{id} | Latest eligible public revision with byline and citation
[**readMyFellowship**](FellowshipApi.md#readmyfellowship) | **GET** /fellowship/me | Read own professional status, application, specialist assignments and latest reports
[**readMyFellowshipReport**](FellowshipApi.md#readmyfellowshipreport) | **GET** /fellowship/me/reports/{id} | Read own latest submission for private review or correction
[**reviewFellowshipApplication**](FellowshipApi.md#reviewfellowshipapplication) | **POST** /fellowship/applications/{id}/review | Record one assigned review or recuse
[**submitFellowshipReport**](FellowshipApi.md#submitfellowshipreport) | **POST** /fellowship/reports | Submit a private original article for checks


# **appealFellowshipDecision**
> FellowshipApplicationReceipt appealFellowshipDecision(id, idempotencyKey, appealFellowshipDecisionRequest)

Request one fresh specialist panel with the original portfolio

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFellowshipApi();
final String id = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String |
final String idempotencyKey = idempotencyKey_example; // String | Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed.
final AppealFellowshipDecisionRequest appealFellowshipDecisionRequest = ; // AppealFellowshipDecisionRequest |

try {
    final response = api.appealFellowshipDecision(id, idempotencyKey, appealFellowshipDecisionRequest);
    print(response);
} catch on DioException (e) {
    print('Exception when calling FellowshipApi->appealFellowshipDecision: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **id** | **String**|  |
 **idempotencyKey** | **String**| Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. |
 **appealFellowshipDecisionRequest** | [**AppealFellowshipDecisionRequest**](AppealFellowshipDecisionRequest.md)|  |

### Return type

[**FellowshipApplicationReceipt**](FellowshipApplicationReceipt.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **applyForFellowship**
> FellowshipApplicationReceipt applyForFellowship(idempotencyKey, applyForFellowshipRequest)

Submit professional samples for independent review

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFellowshipApi();
final String idempotencyKey = idempotencyKey_example; // String | Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed.
final ApplyForFellowshipRequest applyForFellowshipRequest = ; // ApplyForFellowshipRequest |

try {
    final response = api.applyForFellowship(idempotencyKey, applyForFellowshipRequest);
    print(response);
} catch on DioException (e) {
    print('Exception when calling FellowshipApi->applyForFellowship: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **idempotencyKey** | **String**| Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. |
 **applyForFellowshipRequest** | [**ApplyForFellowshipRequest**](ApplyForFellowshipRequest.md)|  |

### Return type

[**FellowshipApplicationReceipt**](FellowshipApplicationReceipt.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **correctFellowshipReport**
> FellowshipReportReceipt correctFellowshipReport(id, idempotencyKey, correctFellowshipReportRequest)

Submit a corrected revision against the current released version

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFellowshipApi();
final String id = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String |
final String idempotencyKey = idempotencyKey_example; // String | Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed.
final CorrectFellowshipReportRequest correctFellowshipReportRequest = ; // CorrectFellowshipReportRequest |

try {
    final response = api.correctFellowshipReport(id, idempotencyKey, correctFellowshipReportRequest);
    print(response);
} catch on DioException (e) {
    print('Exception when calling FellowshipApi->correctFellowshipReport: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **id** | **String**|  |
 **idempotencyKey** | **String**| Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. |
 **correctFellowshipReportRequest** | [**CorrectFellowshipReportRequest**](CorrectFellowshipReportRequest.md)|  |

### Return type

[**FellowshipReportReceipt**](FellowshipReportReceipt.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **readFellowshipReport**
> ReadFellowshipReport200Response readFellowshipReport(id)

Latest eligible public revision with byline and citation

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFellowshipApi();
final String id = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String |

try {
    final response = api.readFellowshipReport(id);
    print(response);
} catch on DioException (e) {
    print('Exception when calling FellowshipApi->readFellowshipReport: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **id** | **String**|  |

### Return type

[**ReadFellowshipReport200Response**](ReadFellowshipReport200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **readMyFellowship**
> ReadMyFellowship200Response readMyFellowship()

Read own professional status, application, specialist assignments and latest reports

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFellowshipApi();

try {
    final response = api.readMyFellowship();
    print(response);
} catch on DioException (e) {
    print('Exception when calling FellowshipApi->readMyFellowship: $e\n');
}
```

### Parameters
This endpoint does not need any parameter.

### Return type

[**ReadMyFellowship200Response**](ReadMyFellowship200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **readMyFellowshipReport**
> readMyFellowshipReport(id)

Read own latest submission for private review or correction

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFellowshipApi();
final String id = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String |

try {
    api.readMyFellowshipReport(id);
} catch on DioException (e) {
    print('Exception when calling FellowshipApi->readMyFellowshipReport: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **id** | **String**|  |

### Return type

void (empty response body)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: Not defined

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **reviewFellowshipApplication**
> reviewFellowshipApplication(id, idempotencyKey, reviewFellowshipApplicationRequest)

Record one assigned review or recuse

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFellowshipApi();
final String id = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String |
final String idempotencyKey = idempotencyKey_example; // String | Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed.
final ReviewFellowshipApplicationRequest reviewFellowshipApplicationRequest = ; // ReviewFellowshipApplicationRequest |

try {
    api.reviewFellowshipApplication(id, idempotencyKey, reviewFellowshipApplicationRequest);
} catch on DioException (e) {
    print('Exception when calling FellowshipApi->reviewFellowshipApplication: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **id** | **String**|  |
 **idempotencyKey** | **String**| Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. |
 **reviewFellowshipApplicationRequest** | [**ReviewFellowshipApplicationRequest**](ReviewFellowshipApplicationRequest.md)|  |

### Return type

void (empty response body)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **submitFellowshipReport**
> FellowshipReportReceipt submitFellowshipReport(idempotencyKey, fellowshipArticle)

Submit a private original article for checks

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFellowshipApi();
final String idempotencyKey = idempotencyKey_example; // String | Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed.
final FellowshipArticle fellowshipArticle = ; // FellowshipArticle |

try {
    final response = api.submitFellowshipReport(idempotencyKey, fellowshipArticle);
    print(response);
} catch on DioException (e) {
    print('Exception when calling FellowshipApi->submitFellowshipReport: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **idempotencyKey** | **String**| Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. |
 **fellowshipArticle** | [**FellowshipArticle**](FellowshipArticle.md)|  |

### Return type

[**FellowshipReportReceipt**](FellowshipReportReceipt.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)
