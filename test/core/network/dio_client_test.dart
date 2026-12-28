import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lythaus/core/config/environment_config.dart';
import 'package:lythaus/core/error/error_codes.dart';
import 'package:lythaus/core/network/dio_client.dart';
import 'package:lythaus/core/network/dio_client_adapter_stub.dart' as fallback;
import 'package:lythaus/core/network/pending_authenticated_operations.dart';
import 'package:lythaus/core/security/device_integrity.dart';
import 'package:lythaus/core/security/device_security_service.dart';
import 'package:lythaus/core/security/security_overrides.dart';
import 'package:mocktail/mocktail.dart';

class _MockDeviceIntegrityService extends Mock
    implements DeviceIntegrityService {}

class _MockDeviceSecurityService extends Mock
    implements DeviceSecurityService {}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test(
    'the fallback adapter leaves platform transport and request settings intact',
    () {
      final config = EnvironmentConfig.configForEnvironment(
        Environment.production,
      );
      final dio = Dio(
        BaseOptions(baseUrl: config.apiBaseUrl, followRedirects: false),
      );
      addTearDown(dio.close);
      final adapter = dio.httpClientAdapter;
      fallback.configureSecureHttpClientAdapter(dio, config, config.apiBaseUrl);
      expect(dio.httpClientAdapter, same(adapter));
      expect(dio.options.baseUrl, config.apiBaseUrl);
      expect(dio.options.followRedirects, isFalse);
    },
  );

  setUpAll(() {
    registerFallbackValue(RequestOptions(path: ''));
  });

  group('CanonicalApiPathInterceptor', () {
    test('owner writes keep one replay key on the approved host', () async {
      final dio = Dio(BaseOptions(baseUrl: 'https://app.lythaus.co/api'));
      addTearDown(dio.close);
      dio.interceptors.add(CanonicalApiPathInterceptor(ownerTesting: true));
      dio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (options, handler) =>
              handler.resolve(Response<void>(requestOptions: options)),
        ),
      );
      final write = await dio.post<void>('/posts');
      expect(
        write.requestOptions.headers['Idempotency-Key'],
        startsWith('owner-'),
      );
      final keyed = await dio.patch<void>(
        '/users/me',
        options: Options(headers: {'Idempotency-Key': 'caller-owned'}),
      );
      expect(keyed.requestOptions.headers['Idempotency-Key'], 'caller-owned');
      for (final response in [
        await dio.get<void>('/posts'),
        await dio.post<void>('https://example.org/api/posts'),
      ]) {
        expect(
          response.requestOptions.headers.containsKey('Idempotency-Key'),
          isFalse,
        );
      }
    });

    for (final (baseUrl, path, expected) in [
      (
        'https://api.lythaus.co/api',
        '/api/users/me',
        'https://api.lythaus.co/api/users/me',
      ),
      (
        'https://api.lythaus.co/api/',
        '/api/users/me',
        'https://api.lythaus.co/api/users/me',
      ),
      (
        'https://api.lythaus.co/api',
        '/feed/discover',
        'https://api.lythaus.co/api/feed/discover',
      ),
      (
        'https://api.lythaus.co',
        '/api/users/me',
        'https://api.lythaus.co/api/users/me',
      ),
      (
        'https://api.lythaus.co/api',
        '/api/users/me?limit=2',
        'https://api.lythaus.co/api/users/me?limit=2',
      ),
      (
        'https://api.lythaus.co/api',
        'https://example.test/api/health',
        'https://example.test/api/health',
      ),
    ]) {
      test('$baseUrl + $path resolves exactly once', () async {
        final dio = Dio(BaseOptions(baseUrl: baseUrl));
        addTearDown(dio.close);
        dio.interceptors.add(CanonicalApiPathInterceptor());
        dio.interceptors.add(CanonicalApiPathInterceptor());
        dio.interceptors.add(
          InterceptorsWrapper(
            onRequest: (options, handler) {
              handler.resolve(
                Response<String>(
                  requestOptions: options,
                  data: options.uri.toString(),
                ),
              );
            },
          ),
        );
        expect((await dio.get<String>(path)).data, expected);
      });
    }
  });

  group('secureDioProvider', () {
    test(
      'platform fallback retains explicit integrity headers without logging payloads',
      () async {
        final legacy = _MockDeviceIntegrityService();
        final current = _MockDeviceSecurityService();
        when(
          () => legacy.checkIntegrity(),
        ).thenThrow(StateError('Platform unavailable'));
        when(() => current.evaluateSecurity()).thenAnswer(
          (_) async => DeviceSecurityState(
            isRootedOrJailbroken: false,
            isEmulator: false,
            isDebugBuild: true,
            lastCheckedAt: DateTime.utc(2026, 9, 29),
          ),
        );
        final container = ProviderContainer(
          overrides: [
            deviceIntegrityServiceProvider.overrideWithValue(legacy),
            deviceSecurityServiceProvider.overrideWithValue(current),
          ],
        );
        addTearDown(container.dispose);
        final dio = container.read(secureDioProvider);
        dio.interceptors.add(
          InterceptorsWrapper(
            onRequest: (options, handler) {
              expect(options.headers['X-Device-Rooted'], 'false');
              expect(options.headers['X-Device-Emulator'], 'false');
              expect(options.headers['X-Device-Debug'], 'true');
              handler.resolve(
                Response<void>(requestOptions: options, statusCode: 200),
              );
            },
          ),
        );
        await dio.get<void>('/feed/discover');
        verify(() => current.evaluateSecurity()).called(1);
      },
    );

    test('creates Dio instance with correct base URL in debug mode', () {
      final container = ProviderContainer();
      addTearDown(container.dispose);

      final dio = container.read(secureDioProvider);
      expect(dio, isA<Dio>());
      expect(dio.options.baseUrl, isNotEmpty);
    });

    test('configures correct timeouts', () {
      final container = ProviderContainer();
      addTearDown(container.dispose);

      final dio = container.read(secureDioProvider);
      expect(dio.options.connectTimeout, equals(const Duration(seconds: 10)));
      expect(dio.options.receiveTimeout, equals(const Duration(seconds: 30)));
      expect(dio.options.sendTimeout, equals(const Duration(seconds: 30)));
    });

    test('sets default headers', () {
      final container = ProviderContainer();
      addTearDown(container.dispose);

      final dio = container.read(secureDioProvider);
      expect(dio.options.headers['Content-Type'], equals('application/json'));
      expect(dio.options.headers['Accept'], equals('application/json'));
      expect(dio.options.headers['User-Agent'], contains('Lythaus-Flutter'));
    });

    test('includes device integrity interceptor', () {
      final container = ProviderContainer();
      addTearDown(container.dispose);

      final dio = container.read(secureDioProvider);
      final hasIntegrityInterceptor = dio.interceptors.any(
        (i) => i.runtimeType.toString().contains('DeviceIntegrity'),
      );
      expect(hasIntegrityInterceptor, isTrue);
    });

    test('includes idempotency retry interceptor', () {
      final container = ProviderContainer();
      addTearDown(container.dispose);

      final dio = container.read(secureDioProvider);
      expect(
        dio.interceptors.whereType<IdempotencyRetryInterceptor>(),
        isNotEmpty,
      );
    });

    test('does not log credentials, response bodies or credential URLs', () {
      final container = ProviderContainer();
      addTearDown(container.dispose);

      final dio = container.read(secureDioProvider);
      expect(dio.interceptors.whereType<LogInterceptor>(), isEmpty);
    });
  });

  group('_DeviceIntegrityInterceptor', () {
    late Dio dio;
    late ProviderContainer container;
    late _MockDeviceIntegrityService integrityService;

    setUp(() {
      integrityService = _MockDeviceIntegrityService();
      container = ProviderContainer(
        overrides: [
          deviceIntegrityServiceProvider.overrideWithValue(integrityService),
        ],
      );

      dio = container.read(secureDioProvider);
      dio.options.baseUrl = 'https://fixture.invalid';
      dio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (options, handler) {
            handler.resolve(
              Response<void>(requestOptions: options, statusCode: 204),
              true,
            );
          },
        ),
      );
    });

    tearDown(() {
      dio.close();
      container.dispose();
    });

    void setIntegrity(DeviceIntegrityStatus status) {
      when(() => integrityService.checkIntegrity()).thenAnswer(
        (_) async => DeviceIntegrityInfo(
          status: status,
          reason: 'Synthetic integrity state',
          checkedAt: DateTime.utc(2026),
          allowPosting: status == DeviceIntegrityStatus.secure,
          allowReading: true,
        ),
      );
    }

    test(
      'secure writes include the integrity header and release the reload lock',
      () async {
        setIntegrity(DeviceIntegrityStatus.secure);
        final response = await dio.post<void>('/test');
        expect(response.requestOptions.headers['X-Device-Rooted'], 'false');
        expect(
          container.read(pendingAuthenticatedOperationsProvider).hasPending,
          isFalse,
        );
        verify(() => integrityService.checkIntegrity()).called(1);
      },
    );

    test(
      'compromised writes are rejected in production with the correct error',
      () async {
        setIntegrity(DeviceIntegrityStatus.compromised);
        final request = dio.post<void>('/test');
        if (Environment.current.isProd) {
          await expectLater(
            request,
            throwsA(
              isA<DioException>()
                  .having((e) => e.type, 'type', DioExceptionType.badResponse)
                  .having((e) => e.response?.statusCode, 'status', 403)
                  .having(
                    (e) => e.response?.data,
                    'payload',
                    containsPair('code', ErrorCodes.deviceIntegrityBlocked),
                  ),
            ),
          );
        } else {
          expect(
            (await request).requestOptions.headers['X-Device-Rooted'],
            'true',
          );
        }
        expect(
          container.read(pendingAuthenticatedOperationsProvider).hasPending,
          isFalse,
        );
        verify(() => integrityService.checkIntegrity()).called(1);
      },
    );

    test(
      'compromised devices can still read and report their status',
      () async {
        setIntegrity(DeviceIntegrityStatus.compromised);
        final response = await dio.get<void>('/test');
        expect(response.statusCode, 204);
        expect(response.requestOptions.headers['X-Device-Rooted'], 'true');
        verify(() => integrityService.checkIntegrity()).called(1);
      },
    );

    test(
      'a temporary QA exception preserves integrity headers and logs its reason without the payload',
      () async {
        setIntegrity(DeviceIntegrityStatus.compromised);
        final original = SecurityOverridesProvider.current;
        final printer = debugPrint;
        addTearDown(() {
          SecurityOverridesProvider.set(original);
          debugPrint = printer;
        });
        final messages = <String>[];
        debugPrint = (message, {wrapWidth}) => messages.add(message ?? '');
        SecurityOverridesProvider.set(
          SecurityOverrideConfig.forQa(
            reason: 'synthetic integrity fixture',
            relaxDeviceIntegrity: true,
          ),
        );

        final response = await dio.post<void>(
          '/test',
          data: {'body': 'private-text'},
        );
        expect(response.requestOptions.headers['X-Device-Rooted'], 'true');
        final audit = messages.singleWhere(
          (line) => line.contains('override_applied'),
        );
        expect(audit, contains('synthetic integrity fixture'));
        expect(audit, contains('device_integrity'));
        expect(messages.join(), isNot(contains('private-text')));
      },
    );
  });

  group('getHttpClientConfig', () {
    test('returns configuration with correct values', () {
      final config = getHttpClientConfig();

      expect(config, isA<HttpClientConfig>());
      expect(config.baseUrl, isNotEmpty);
      expect(config.integrityChecksEnabled, isTrue);
      expect(config.connectTimeout, equals(const Duration(seconds: 10)));
      expect(config.receiveTimeout, equals(const Duration(seconds: 30)));
    });

    test('toJson returns all config properties', () {
      final config = getHttpClientConfig();
      final json = config.toJson();

      expect(json, containsPair('baseUrl', isA<String>()));
      expect(json, containsPair('certPinningEnabled', isA<bool>()));
      expect(json, containsPair('integrityChecksEnabled', true));
      expect(json, containsPair('connectTimeoutSeconds', 10));
      expect(json, containsPair('receiveTimeoutSeconds', 30));
    });

    test(
      'certificate pinning follows the environment policy and requires HTTPS',
      () {
        final config = getHttpClientConfig();
        final policy = EnvironmentConfig.configForEnvironment(
          Environment.current,
        );
        expect(config.baseUrl, policy.apiBaseUrl);
        expect(
          config.certPinningEnabled,
          Uri.parse(config.baseUrl).isScheme('https') &&
              policy.security.tlsPins.enabled,
        );
      },
    );
  });

  group('HttpClientConfig', () {
    test('creates config with all required fields', () {
      const config = HttpClientConfig(
        baseUrl: 'https://example.com/api',
        certPinningEnabled: true,
        integrityChecksEnabled: true,
        connectTimeout: Duration(seconds: 10),
        receiveTimeout: Duration(seconds: 30),
      );

      expect(config.baseUrl, equals('https://example.com/api'));
      expect(config.certPinningEnabled, isTrue);
      expect(config.integrityChecksEnabled, isTrue);
    });
  });
}
