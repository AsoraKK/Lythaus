//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'record_discovery_impression_request.g.dart';

/// RecordDiscoveryImpressionRequest
///
/// Properties:
/// * [receipt]
@BuiltValue()
abstract class RecordDiscoveryImpressionRequest implements Built<RecordDiscoveryImpressionRequest, RecordDiscoveryImpressionRequestBuilder> {
  @BuiltValueField(wireName: r'receipt')
  String get receipt;

  RecordDiscoveryImpressionRequest._();

  factory RecordDiscoveryImpressionRequest([void updates(RecordDiscoveryImpressionRequestBuilder b)]) = _$RecordDiscoveryImpressionRequest;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(RecordDiscoveryImpressionRequestBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<RecordDiscoveryImpressionRequest> get serializer => _$RecordDiscoveryImpressionRequestSerializer();
}

class _$RecordDiscoveryImpressionRequestSerializer implements PrimitiveSerializer<RecordDiscoveryImpressionRequest> {
  @override
  final Iterable<Type> types = const [RecordDiscoveryImpressionRequest, _$RecordDiscoveryImpressionRequest];

  @override
  final String wireName = r'RecordDiscoveryImpressionRequest';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    RecordDiscoveryImpressionRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'receipt';
    yield serializers.serialize(
      object.receipt,
      specifiedType: const FullType(String),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    RecordDiscoveryImpressionRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required RecordDiscoveryImpressionRequestBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'receipt':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.receipt = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  RecordDiscoveryImpressionRequest deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = RecordDiscoveryImpressionRequestBuilder();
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
