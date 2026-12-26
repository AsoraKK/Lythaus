# lythaus_api_client.api.FeedApi

## Load the API package
```dart
import 'package:lythaus_api_client/api.dart';
```

All URIs are relative to *https://api.lythaus.co/api*

Method | HTTP request | Description
------------- | ------------- | -------------
[**feedDeveloping**](FeedApi.md#feeddeveloping) | **GET** /feed/developing | List recent topics with multiple human bylines
[**feedDiscover**](FeedApi.md#feeddiscover) | **GET** /feed/discover | List the public discovery feed or search a tag
[**feedFollowing**](FeedApi.md#feedfollowing) | **GET** /feed/following | List posts by accounts the reader follows
[**feedList**](FeedApi.md#feedlist) | **GET** /feed | List the authenticated personal feed
[**feedNews**](FeedApi.md#feednews) | **GET** /feed/news | List the Black-tier News Board
[**getDiscoverySettings**](FeedApi.md#getdiscoverysettings) | **GET** /feed/discovery-settings | Read private Discovery settings
[**newsBoardGetLegacy**](FeedApi.md#newsboardgetlegacy) | **GET** /news-board | List the Black-tier News Board
[**recordDiscoveryImpression**](FeedApi.md#recorddiscoveryimpression) | **POST** /feed/impressions | Acknowledge a visible Discovery item
[**updateDiscoverySettings**](FeedApi.md#updatediscoverysettings) | **PUT** /feed/discovery-settings | Save a revision of private Discovery settings


# **feedDeveloping**
> DiscoveryFeedPage feedDeveloping(limit)

List recent topics with multiple human bylines

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFeedApi();
final int limit = 56; // int |

try {
    final response = api.feedDeveloping(limit);
    print(response);
} catch on DioException (e) {
    print('Exception when calling FeedApi->feedDeveloping: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **limit** | **int**|  | [optional] [default to 25]

### Return type

[**DiscoveryFeedPage**](DiscoveryFeedPage.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **feedDiscover**
> DiscoveryFeedPage feedDiscover(cursor, limit, q, tag)

List the public discovery feed or search a tag

Anonymous callers receive the public page. Authenticated callers additionally receive block and mute filtering. Supplying tag requests exact hashtag search in chronological order; tag search currently returns unavailable until a migration-backed exact-token index passes representative-scale validation.

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFeedApi();
final String cursor = cursor_example; // String | Opaque keyset cursor returned by the preceding page.
final int limit = 56; // int |
final String q = q_example; // String | Public text, topic, display name or handle. Mutually exclusive with tag.
final String tag = tag_example; // String | Exact hashtag token, with an optional leading

try {
    final response = api.feedDiscover(cursor, limit, q, tag);
    print(response);
} catch on DioException (e) {
    print('Exception when calling FeedApi->feedDiscover: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **cursor** | **String**| Opaque keyset cursor returned by the preceding page. | [optional]
 **limit** | **int**|  | [optional] [default to 25]
 **q** | **String**| Public text, topic, display name or handle. Mutually exclusive with tag. | [optional]
 **tag** | **String**| Exact hashtag token, with an optional leading | [optional]

### Return type

[**DiscoveryFeedPage**](DiscoveryFeedPage.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **feedFollowing**
> DiscoveryFeedPage feedFollowing(limit, cursor)

List posts by accounts the reader follows

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFeedApi();
final int limit = 56; // int |
final String cursor = cursor_example; // String |

try {
    final response = api.feedFollowing(limit, cursor);
    print(response);
} catch on DioException (e) {
    print('Exception when calling FeedApi->feedFollowing: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **limit** | **int**|  | [optional] [default to 25]
 **cursor** | **String**|  | [optional]

### Return type

[**DiscoveryFeedPage**](DiscoveryFeedPage.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **feedList**
> PersonalFeedPage feedList(cursor, limit)

List the authenticated personal feed

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFeedApi();
final String cursor = cursor_example; // String | Opaque keyset cursor returned by the preceding page.
final int limit = 56; // int |

try {
    final response = api.feedList(cursor, limit);
    print(response);
} catch on DioException (e) {
    print('Exception when calling FeedApi->feedList: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **cursor** | **String**| Opaque keyset cursor returned by the preceding page. | [optional]
 **limit** | **int**|  | [optional] [default to 25]

### Return type

[**PersonalFeedPage**](PersonalFeedPage.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **feedNews**
> NewsBoardFeedPage feedNews(cursor, limit)

List the Black-tier News Board

This is an authenticated Black-only entitlement. Free and Premium callers receive a forbidden response; there is no preview contract.

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFeedApi();
final String cursor = cursor_example; // String | Opaque keyset cursor returned by the preceding page.
final int limit = 56; // int |

try {
    final response = api.feedNews(cursor, limit);
    print(response);
} catch on DioException (e) {
    print('Exception when calling FeedApi->feedNews: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **cursor** | **String**| Opaque keyset cursor returned by the preceding page. | [optional]
 **limit** | **int**|  | [optional] [default to 25]

### Return type

[**NewsBoardFeedPage**](NewsBoardFeedPage.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **getDiscoverySettings**
> DiscoveryPreferences getDiscoverySettings()

Read private Discovery settings

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFeedApi();

try {
    final response = api.getDiscoverySettings();
    print(response);
} catch on DioException (e) {
    print('Exception when calling FeedApi->getDiscoverySettings: $e\n');
}
```

### Parameters
This endpoint does not need any parameter.

### Return type

[**DiscoveryPreferences**](DiscoveryPreferences.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **newsBoardGetLegacy**
> NewsBoardFeedPage newsBoardGetLegacy(cursor, limit)

List the Black-tier News Board

Compatibility alias for `/feed/news`. This is an authenticated Black-only entitlement.

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFeedApi();
final String cursor = cursor_example; // String | Opaque keyset cursor returned by the preceding page.
final int limit = 56; // int |

try {
    final response = api.newsBoardGetLegacy(cursor, limit);
    print(response);
} catch on DioException (e) {
    print('Exception when calling FeedApi->newsBoardGetLegacy: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **cursor** | **String**| Opaque keyset cursor returned by the preceding page. | [optional]
 **limit** | **int**|  | [optional] [default to 25]

### Return type

[**NewsBoardFeedPage**](NewsBoardFeedPage.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **recordDiscoveryImpression**
> recordDiscoveryImpression(recordDiscoveryImpressionRequest)

Acknowledge a visible Discovery item

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFeedApi();
final RecordDiscoveryImpressionRequest recordDiscoveryImpressionRequest = ; // RecordDiscoveryImpressionRequest |

try {
    api.recordDiscoveryImpression(recordDiscoveryImpressionRequest);
} catch on DioException (e) {
    print('Exception when calling FeedApi->recordDiscoveryImpression: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **recordDiscoveryImpressionRequest** | [**RecordDiscoveryImpressionRequest**](RecordDiscoveryImpressionRequest.md)|  |

### Return type

void (empty response body)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: Not defined

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **updateDiscoverySettings**
> DiscoveryPreferences updateDiscoverySettings(discoveryPreferences)

Save a revision of private Discovery settings

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getFeedApi();
final DiscoveryPreferences discoveryPreferences = ; // DiscoveryPreferences |

try {
    final response = api.updateDiscoverySettings(discoveryPreferences);
    print(response);
} catch on DioException (e) {
    print('Exception when calling FeedApi->updateDiscoverySettings: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **discoveryPreferences** | [**DiscoveryPreferences**](DiscoveryPreferences.md)|  |

### Return type

[**DiscoveryPreferences**](DiscoveryPreferences.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)
