//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:lythaus_api_client/src/model/discovery_options.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'discovery_preferences.g.dart';

/// DiscoveryPreferences
///
/// Properties:
/// * [settings]
/// * [revision]
@BuiltValue()
abstract class DiscoveryPreferences implements Built<DiscoveryPreferences, DiscoveryPreferencesBuilder> {
  @BuiltValueField(wireName: r'settings')
  DiscoveryOptions get settings;

  @BuiltValueField(wireName: r'revision')
  int get revision;

  DiscoveryPreferences._();

  factory DiscoveryPreferences([void updates(DiscoveryPreferencesBuilder b)]) = _$DiscoveryPreferences;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(DiscoveryPreferencesBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<DiscoveryPreferences> get serializer => _$DiscoveryPreferencesSerializer();
}

class _$DiscoveryPreferencesSerializer implements PrimitiveSerializer<DiscoveryPreferences> {
  @override
  final Iterable<Type> types = const [DiscoveryPreferences, _$DiscoveryPreferences];

  @override
  final String wireName = r'DiscoveryPreferences';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    DiscoveryPreferences object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'settings';
    yield serializers.serialize(
      object.settings,
      specifiedType: const FullType(DiscoveryOptions),
    );
    yield r'revision';
    yield serializers.serialize(
      object.revision,
      specifiedType: const FullType(int),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    DiscoveryPreferences object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required DiscoveryPreferencesBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'settings':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(DiscoveryOptions),
          ) as DiscoveryOptions;
          result.settings.replace(valueDes);
          break;
        case r'revision':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(int),
          ) as int;
          result.revision = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  DiscoveryPreferences deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = DiscoveryPreferencesBuilder();
    final serializedList = (serialized as Iterable<Object?>).toList();
    final unhandled = <Object?>[];
    _deserializeProperties(
      serializers,
      serialized,
      specifiedType: specifiedType,
      serializedList: serializedList,
      unhandled: unhandled,
      result: result,
    );
    return result.build();
  }
}
